/**
 * Flux Sync — reference backend for the Flux Sync protocol v1.
 *
 * Cloudflare Worker + D1. Sign-in is Clerk (via the device-link page, or a
 * Clerk session JWT sent directly by a web client) or, for self-hosting
 * without Clerk, static per-user tokens. See docs/SYNC.md.
 */
import {
  KIND_PATTERN,
  LIMITS,
  SYNC_PROTOCOL,
  invalidRecord,
  type SyncInfo,
  type SyncRecord,
  type SyncResponse,
} from "../../../packages/sync-client/src/protocol";
import { authenticate, clerkFrontendApi, randomToken, sha256, verifyClerkToken, type Principal } from "./auth";
import type { Env, ExecutionContextLike } from "./env";
import { archivoWoff2, FLUX_MARK_SVG } from "./brand";
import { linkPage } from "./link-page";

const CLERK_PROXY_PATH = "/__clerk";

const MAX_BODY = 1024 * 1024;
const CODE_TTL = 10 * 60_000;
const POLL_INTERVAL = 5;
/** Future timestamps are clamped so one device with a fast clock cannot win forever. */
const MAX_FUTURE = 5 * 60_000;
const MAX_PULL = 1000;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  const allowed = (env.ALLOWED_ORIGINS ?? "*").split(",").map((o) => o.trim()).filter(Boolean);
  if (!allowed.includes("*") && !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": allowed.includes("*") ? "*" : origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Flux-Sync-Protocol, Flux-Device-Id",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extra,
    },
  });
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > MAX_BODY) throw new HttpError(413, "Request body is too large.");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Request body is too large.");
  try {
    const body = JSON.parse(text || "{}");
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Request body must be a JSON object.");
  }
}

async function limit(env: Env, key: string) {
  if (!env.RATE_LIMIT) return;
  const { success } = await env.RATE_LIMIT.limit({ key });
  if (!success) throw new HttpError(429, "Too many requests. Try again shortly.");
}

function clientIp(request: Request) {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

async function requireAuth(request: Request, env: Env) {
  const principal = await authenticate(request, env);
  if (!principal) throw new HttpError(401, "Sign in again to keep syncing.");
  return principal;
}

function ensureUser(env: Env, userId: string) {
  return env.DB.prepare("INSERT OR IGNORE INTO users (id, seq, created_at) VALUES (?, 0, ?)").bind(userId, Date.now());
}

function authMethods(env: Env): SyncInfo["auth"] {
  const methods: SyncInfo["auth"] = [];
  if (clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY)) methods.push("device", "clerk");
  if (env.SYNC_TOKENS) methods.push("token");
  return methods;
}

// --- Device link (RFC 8628 style) ----------------------------------------------

function userCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const letters = [...bytes].map((b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join("");
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

function normalizeUserCode(input: unknown) {
  const raw = typeof input === "string" ? input.toUpperCase().replace(/[^A-Z]/g, "") : "";
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : null;
}

function cleanName(input: unknown) {
  const name = typeof input === "string" ? input.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64) : "";
  return name || "Flux device";
}

async function deviceStart(request: Request, env: Env, url: URL) {
  if (!authMethods(env).includes("device")) throw new HttpError(404, "Device sign-in is not enabled on this server.");
  await limit(env, `start:${clientIp(request)}`);
  const body = await readJson(request);
  const deviceCode = randomToken(32);
  const now = Date.now();
  let code = userCode();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM device_codes WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO device_codes (device_code_hash, user_code, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
          .bind(await sha256(deviceCode), code, cleanName(body.name), now, now + CODE_TTL),
      ]);
      break;
    } catch (error) {
      if (attempt === 2) throw error;
      code = userCode();
    }
  }
  const verificationUri = `${url.origin}/link`;
  return json({
    deviceCode, userCode: code, verificationUri,
    verificationUriComplete: `${verificationUri}?code=${encodeURIComponent(code)}`,
    interval: POLL_INTERVAL, expiresIn: CODE_TTL / 1000,
  });
}

async function deviceApprove(request: Request, env: Env) {
  // Only a fresh Clerk sign-in may approve a device, never another device token.
  const token = /^Bearer\s+(\S+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  const sub = token ? await verifyClerkToken(env, token).catch(() => null) : null;
  if (!sub) throw new HttpError(401, "Sign in to approve this device.");
  await limit(env, `approve:${sub}`);
  const code = normalizeUserCode((await readJson(request)).userCode);
  if (!code) throw new HttpError(400, "Enter the 8-letter code shown on your device.");
  const userId = `clerk:${sub}`;
  const now = Date.now();
  const [, update] = await env.DB.batch<{ name: string }>([
    ensureUser(env, userId),
    env.DB.prepare("UPDATE device_codes SET user_id = ? WHERE user_code = ? AND expires_at >= ? AND user_id IS NULL RETURNING name")
      .bind(userId, code, now),
  ]);
  const name = update?.results[0]?.name;
  if (!name) throw new HttpError(404, "That code is invalid or has expired. Start again on your device.");
  return json({ ok: true, name });
}

async function deviceToken(request: Request, env: Env) {
  await limit(env, `poll:${clientIp(request)}`);
  const deviceCode = (await readJson(request)).deviceCode;
  if (typeof deviceCode !== "string" || deviceCode.length < 20 || deviceCode.length > 128) {
    throw new HttpError(400, "Invalid device code.");
  }
  const hash = await sha256(deviceCode);
  const row = await env.DB.prepare("SELECT user_code, name, user_id, expires_at FROM device_codes WHERE device_code_hash = ?")
    .bind(hash).first<{ user_code: string; name: string; user_id: string | null; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) {
    return json({ error: "This sign-in code expired. Start again." }, 410);
  }
  if (!row.user_id) return json({ error: "authorization_pending" }, 428);
  const token = `fxs_${randomToken(32)}`;
  const deviceId = `dev_${randomToken(12)}`;
  // Delete-then-insert in one transaction: a code can mint exactly one token.
  const [removed] = await env.DB.batch([
    env.DB.prepare("DELETE FROM device_codes WHERE device_code_hash = ? AND user_id = ? RETURNING user_code").bind(hash, row.user_id),
    env.DB.prepare(`INSERT INTO devices (id, user_id, name, token_hash, created_at)
                    SELECT ?, ?, ?, ?, ? WHERE changes() > 0`)
      .bind(deviceId, row.user_id, row.name, await sha256(token), Date.now()),
  ]);
  if (!removed?.results.length) return json({ error: "This sign-in code was already used." }, 410);
  return json({ token, deviceId, userId: row.user_id });
}

// --- Sync -------------------------------------------------------------------------

interface Row {
  kind: string; key: string; value: string | null; deleted: number; updated_at: number; device_id: string; seq: number;
}

function toRecord(row: Row): SyncRecord {
  let value: unknown = null;
  if (!row.deleted && row.value !== null) {
    try {
      value = JSON.parse(row.value);
    } catch {
      value = null;
    }
  }
  return {
    kind: row.kind, key: row.key, value, updatedAt: row.updated_at, deviceId: row.device_id,
    ...(row.deleted ? { deleted: true } : {}),
  };
}

function parseCursor(input: unknown) {
  if (input === null || input === undefined || input === "") return 0;
  const value = typeof input === "string" && /^\d{1,15}$/.test(input) ? Number(input) : NaN;
  if (!Number.isSafeInteger(value)) throw new HttpError(400, "Invalid cursor.");
  return value;
}

async function sync(request: Request, env: Env, principal: Principal): Promise<Response> {
  await limit(env, `sync:${principal.userId}`);
  const body = await readJson(request);
  const cursor = parseCursor(body.cursor);
  const pullLimit = Math.max(1, Math.min(MAX_PULL, Number(body.limit) || 500));
  const input = Array.isArray(body.changes) ? body.changes : [];
  if (input.length > LIMITS.maxChanges) throw new HttpError(413, `Send at most ${LIMITS.maxChanges} changes per request.`);
  const now = Date.now();

  // Validate, clamp and de-duplicate (newest wins within one request).
  const pending = new Map<string, [string, string, string | null, number, number]>();
  for (const candidate of input) {
    if (invalidRecord(candidate)) continue;
    const record = candidate as SyncRecord;
    if (!KIND_PATTERN.test(record.kind)) continue;
    const updatedAt = Math.min(Math.floor(record.updatedAt), now + MAX_FUTURE);
    const id = `${record.kind}\u0000${record.key}`;
    const previous = pending.get(id);
    if (previous && previous[4] >= updatedAt) continue;
    pending.set(id, [record.kind, record.key, record.deleted ? null : JSON.stringify(record.value), record.deleted ? 1 : 0, updatedAt]);
  }
  const rows = [...pending.values()];

  const statements = [ensureUser(env, principal.userId)];
  let accepted = 0;
  let rejectedStatement = -1;
  let acceptedStatement = -1;
  if (rows.length) {
    // seq values: the counter is bumped by n, then row i takes (seq - n + 1 + i).
    const payload = JSON.stringify(rows.map((row, index) => [...row, rows.length - 1 - index]));
    statements.push(
      env.DB.prepare("UPDATE users SET seq = seq + ? WHERE id = ?").bind(rows.length, principal.userId),
      env.DB.prepare(`
        INSERT INTO records (user_id, kind, key, value, deleted, updated_at, device_id, seq)
        SELECT ?1, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'),
               json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]'), ?2,
               (SELECT seq FROM users WHERE id = ?1) - json_extract(j.value, '$[5]')
        FROM json_each(?3) AS j WHERE true
        ON CONFLICT (user_id, kind, key) DO UPDATE SET
          value = excluded.value, deleted = excluded.deleted, updated_at = excluded.updated_at,
          device_id = excluded.device_id, seq = excluded.seq
        WHERE excluded.updated_at > records.updated_at
           OR (excluded.updated_at = records.updated_at AND excluded.device_id > records.device_id)
        RETURNING kind, key`).bind(principal.userId, principal.deviceId, payload),
    );
    acceptedStatement = statements.length - 1;
    // Rejected writes: send the winning record back so the client converges.
    statements.push(env.DB.prepare(`
      SELECT r.kind, r.key, r.value, r.deleted, r.updated_at, r.device_id, r.seq
      FROM json_each(?2) AS j
      JOIN records r ON r.user_id = ?1 AND r.kind = json_extract(j.value, '$[0]') AND r.key = json_extract(j.value, '$[1]')
      WHERE r.device_id <> ?3 AND r.seq <= ?4`)
      .bind(principal.userId, payload, principal.deviceId, cursor));
    rejectedStatement = statements.length - 1;
  }
  // Pull and read the counter in the same transaction so no write can slip between.
  statements.push(
    env.DB.prepare(`SELECT kind, key, value, deleted, updated_at, device_id, seq FROM records
                    WHERE user_id = ? AND seq > ? AND device_id <> ? ORDER BY seq LIMIT ?`)
      .bind(principal.userId, cursor, principal.deviceId, pullLimit + 1),
    env.DB.prepare("SELECT seq FROM users WHERE id = ?").bind(principal.userId),
  );
  const results = await env.DB.batch<Row & { seq: number }>(statements);
  const pulled = results[results.length - 2]!.results as Row[];
  const head = Number((results[results.length - 1]!.results[0] as { seq?: number } | undefined)?.seq ?? 0);
  if (acceptedStatement >= 0) accepted = results[acceptedStatement]!.results.length;
  const more = pulled.length > pullLimit;
  const page = more ? pulled.slice(0, pullLimit) : pulled;
  const changes = page.map(toRecord);
  if (rejectedStatement >= 0) changes.push(...(results[rejectedStatement]!.results as Row[]).map(toRecord));
  const response: SyncResponse = {
    cursor: String(more ? page[page.length - 1]!.seq : Math.max(head, cursor)),
    changes, accepted, more, serverTime: Date.now(),
  };
  return json(response);
}

// --- Devices and account -----------------------------------------------------------

async function listDevices(env: Env, principal: Principal) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, created_at, last_seen_at FROM devices WHERE user_id = ? ORDER BY created_at DESC",
  ).bind(principal.userId).all<{ id: string; name: string; created_at: number; last_seen_at: number | null }>();
  return json({ devices: results.map((d) => ({
    id: d.id, name: d.name, createdAt: d.created_at, lastSeenAt: d.last_seen_at, current: d.id === principal.deviceId,
  })) });
}

async function revokeDevice(env: Env, principal: Principal, id: string) {
  const target = id === "current" ? principal.deviceId : id;
  await env.DB.prepare("DELETE FROM devices WHERE id = ? AND user_id = ?").bind(target, principal.userId).run();
  return json({ ok: true });
}

async function deleteAccount(env: Env, principal: Principal) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM records WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM devices WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM device_codes WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(principal.userId),
  ]);
  return json({ ok: true });
}

function touch(env: Env, ctx: ExecutionContextLike | undefined, principal: Principal) {
  if (principal.via !== "device") return;
  const now = Date.now();
  const write = env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)")
    .bind(now, principal.deviceId, now - 3600_000).run().catch(() => undefined);
  if (ctx) ctx.waitUntil(write);
}

// --- Clerk proxy ---------------------------------------------------------------------

function clerkProxyEnabled(env: Env) {
  return env.CLERK_PROXY === "true" && Boolean(env.CLERK_SECRET_KEY) && Boolean(clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY));
}

function wantsHtml(request: Request) {
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

/** Forwards `/__clerk/*` to Clerk's Frontend API (Clerk's documented proxy contract). */
async function clerkProxy(request: Request, env: Env, url: URL) {
  const frontendApi = clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY);
  if (!frontendApi || !clerkProxyEnabled(env)) return json({ error: "Not found." }, 404);
  const target = new URL(`https://${frontendApi}${url.pathname.slice(CLERK_PROXY_PATH.length) || "/"}${url.search}`);
  const headers = new Headers(request.headers);
  for (const name of ["host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-real-ip"]) headers.delete(name);
  headers.set("Clerk-Proxy-Url", `${url.origin}${CLERK_PROXY_PATH}`);
  headers.set("Clerk-Secret-Key", env.CLERK_SECRET_KEY!);
  headers.set("X-Forwarded-For", clientIp(request));
  const upstream = await fetch(target, {
    method: request.method, headers, redirect: "manual",
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
  });
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: new Headers(upstream.headers) });
}

// --- Router ------------------------------------------------------------------------

async function route(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === CLERK_PROXY_PATH || pathname.startsWith(`${CLERK_PROXY_PATH}/`)) return clerkProxy(request, env, url);
  // People who type the server address into a browser land on the sign-in page.
  if (method === "GET" && pathname === "/" && wantsHtml(request) && clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY)) {
    return new Response(null, { status: 302, headers: { Location: "/link", "Cache-Control": "no-store" } });
  }
  if (method === "GET" && (pathname === "/" || pathname === "/v1/info")) {
    const info: SyncInfo = {
      protocol: SYNC_PROTOCOL, name: env.SERVICE_NAME || "Flux Sync", auth: authMethods(env),
      ...(authMethods(env).includes("device") ? { linkUrl: `${url.origin}/link` } : {}),
      limits: { maxChanges: LIMITS.maxChanges, maxValueBytes: LIMITS.maxValueBytes, maxKeyLength: LIMITS.maxKeyLength },
    };
    return json(info);
  }
  if (method === "GET" && pathname === "/assets/archivo.woff2") {
    return new Response(archivoWoff2(), { headers: {
      "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
    } });
  }
  if (method === "GET" && (pathname === "/favicon.svg" || pathname === "/favicon.ico")) {
    return new Response(FLUX_MARK_SVG, { headers: {
      "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff",
    } });
  }
  if (method === "GET" && pathname === "/link") {
    const frontendApi = clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY);
    if (!frontendApi) return new Response("Device sign-in is not enabled on this server.", { status: 404 });
    const nonce = randomToken(16);
    const { html, csp } = linkPage({
      service: env.SERVICE_NAME || "Flux Sync", publishableKey: env.CLERK_PUBLISHABLE_KEY!.trim(), frontendApi, nonce,
      proxyUrl: clerkProxyEnabled(env) ? `${url.origin}${CLERK_PROXY_PATH}` : null,
    });
    return new Response(html, { headers: {
      "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp, "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    } });
  }
  if (method === "POST" && pathname === "/v1/device/start") return deviceStart(request, env, url);
  if (method === "POST" && pathname === "/v1/device/approve") return deviceApprove(request, env);
  if (method === "POST" && pathname === "/v1/device/token") return deviceToken(request, env);

  if (pathname.startsWith("/v1/")) {
    const principal = await requireAuth(request, env);
    touch(env, ctx, principal);
    if (method === "POST" && pathname === "/v1/sync") return sync(request, env, principal);
    if (method === "GET" && pathname === "/v1/devices") return listDevices(env, principal);
    const device = /^\/v1\/devices\/([A-Za-z0-9_:-]{1,80})$/.exec(pathname);
    if (method === "DELETE" && device) return revokeDevice(env, principal, device[1]!);
    if (method === "DELETE" && pathname === "/v1/account") return deleteAccount(env, principal);
  }
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let response: Response;
    try {
      response = await route(request, env, ctx);
    } catch (error) {
      if (error instanceof HttpError) response = json({ error: error.message }, error.status);
      else {
        console.error("flux-sync", error);
        response = json({ error: "The sync server hit an error. Try again." }, 500);
      }
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
};
