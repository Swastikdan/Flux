/**
 * Device link (RFC 8628 style): a device starts a code, a person approves it
 * on `/link` after a fresh Clerk sign-in, and the device polls for its token.
 */
import { authMethods, randomToken, sha256, verifyClerkToken } from "./auth";
import type { Env } from "./env";
import { clientIp, ensureUser, HttpError, json, limit, readJson } from "./http";

const CODE_TTL = 10 * 60_000;
const POLL_INTERVAL = 5;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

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

/** `POST /v1/device/start`: issues a device code and the short user code. */
export async function deviceStart(request: Request, env: Env, url: URL) {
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

/** `POST /v1/device/approve`: binds a user code to the signed-in Clerk user. */
export async function deviceApprove(request: Request, env: Env) {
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

/** `POST /v1/device/token`: the device's poll; mints one token once approved. */
export async function deviceToken(request: Request, env: Env) {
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
