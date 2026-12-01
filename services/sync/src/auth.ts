/** Authentication: device tokens, Clerk session JWTs and static `SYNC_TOKENS`. */
import type { SyncInfo } from "../../../packages/sync-client/src/protocol";
import type { Env } from "./env";

/** Who a request acts for. */
export interface Principal {
  userId: string;
  deviceId: string;
  via: "device" | "clerk" | "token";
}

const encoder = new TextEncoder();

export function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two equal-length hex digests. */
function sameDigest(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- Clerk ---------------------------------------------------------------------

/** `pk_test_<base64("foo.clerk.accounts.dev$")>` → `foo.clerk.accounts.dev`. */
export function clerkFrontendApi(publishableKey: string | undefined) {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey?.trim() ?? "");
  if (!match) return null;
  try {
    const host = new TextDecoder().decode(fromBase64url(match[1]!.replace(/=+$/, ""))).replace(/\$$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** Sign-in methods this deployment offers, as advertised by `/v1/info`. */
export function authMethods(env: Env): SyncInfo["auth"] {
  const methods: SyncInfo["auth"] = [];
  if (clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY)) methods.push("device", "clerk");
  if (env.SYNC_TOKENS) methods.push("token");
  return methods;
}

export function clerkIssuer(env: Env) {
  if (env.CLERK_ISSUER) return env.CLERK_ISSUER.replace(/\/+$/, "");
  const host = clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY);
  return host ? `https://${host}` : null;
}

interface Jwk { kid?: string; kty: string; n?: string; e?: string; alg?: string }
let jwksCache: { url: string; keys: Jwk[]; fetchedAt: number } | null = null;
const importedKeys = new Map<string, CryptoKey>();

async function jwks(url: string, refresh: boolean) {
  const now = Date.now();
  const fresh = jwksCache?.url === url && now - jwksCache.fetchedAt < (refresh ? 60_000 : 3600_000);
  if (fresh) return jwksCache!.keys;
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Could not load Clerk signing keys.");
  const body = await response.json() as { keys?: Jwk[] };
  jwksCache = { url, keys: Array.isArray(body.keys) ? body.keys : [], fetchedAt: now };
  importedKeys.clear();
  return jwksCache.keys;
}

/** Test hook: preload signing keys without network access. */
export function primeJwks(url: string, keys: Jwk[]) {
  jwksCache = { url, keys, fetchedAt: Date.now() };
  importedKeys.clear();
}

async function signingKey(url: string, kid: string) {
  let key = (await jwks(url, false)).find((candidate) => candidate.kid === kid);
  // Clerk rotates keys; refetch (rate-limited) before giving up on an unknown kid.
  key ??= (await jwks(url, true)).find((candidate) => candidate.kid === kid);
  if (!key || key.kty !== "RSA") return null;
  let imported = importedKeys.get(kid);
  if (!imported) {
    imported = await crypto.subtle.importKey("jwk", { kty: "RSA", n: key.n, e: key.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    importedKeys.set(kid, imported);
  }
  return imported;
}

/** Verify a Clerk session JWT. Returns the Clerk user id (`sub`) or null. */
export async function verifyClerkToken(env: Env, token: string): Promise<string | null> {
  const issuer = clerkIssuer(env);
  if (!issuer) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let claims: { sub?: string; iss?: string; exp?: number; nbf?: number; azp?: string };
  try {
    header = JSON.parse(new TextDecoder().decode(fromBase64url(parts[0]!)));
    claims = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1]!)));
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
  const now = Math.floor(Date.now() / 1000);
  const leeway = 30;
  if (typeof claims.exp !== "number" || claims.exp + leeway < now) return null;
  if (typeof claims.nbf === "number" && claims.nbf - leeway > now) return null;
  if (claims.iss !== issuer) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  const parties = (env.CLERK_AUTHORIZED_PARTIES ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (parties.length && (!claims.azp || !parties.includes(claims.azp))) return null;
  const key = await signingKey(env.CLERK_JWKS_URL || `${issuer}/.well-known/jwks.json`, header.kid);
  if (!key) return null;
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(parts[2]!),
    encoder.encode(`${parts[0]}.${parts[1]}`));
  return valid ? claims.sub : null;
}

// --- Static self-host tokens -------------------------------------------------------

async function staticTokenUser(env: Env, token: string) {
  if (!env.SYNC_TOKENS) return null;
  const digest = await sha256(token);
  let found: string | null = null;
  for (const pair of env.SYNC_TOKENS.split(",")) {
    const index = pair.indexOf(":");
    if (index <= 0) continue;
    const user = pair.slice(0, index).trim();
    const secret = pair.slice(index + 1).trim();
    // Short secrets are refused outright rather than silently accepted.
    if (secret.length < 24 || !/^[a-z0-9_.-]{1,64}$/i.test(user)) continue;
    if (sameDigest(await sha256(secret), digest)) found = user;
  }
  return found;
}

const DEVICE_HEADER = /^[A-Za-z0-9_-]{8,64}$/;

/** Resolve the request's bearer credential to a principal. */
export async function authenticate(request: Request, env: Env): Promise<Principal | null> {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(\S{16,4096})$/.exec(header);
  if (!match) return null;
  const token = match[1]!;
  const clientDevice = request.headers.get("Flux-Device-Id");
  const suffix = clientDevice && DEVICE_HEADER.test(clientDevice) ? clientDevice : "default";
  if (token.startsWith("fxs_")) {
    const row = await env.DB.prepare("SELECT id, user_id FROM devices WHERE token_hash = ?")
      .bind(await sha256(token)).first<{ id: string; user_id: string }>();
    return row ? { userId: row.user_id, deviceId: row.id, via: "device" } : null;
  }
  const user = await staticTokenUser(env, token);
  if (user) return { userId: `token:${user}`, deviceId: `token:${suffix}`, via: "token" };
  const clerk = await verifyClerkToken(env, token).catch(() => null);
  if (clerk) return { userId: `clerk:${clerk}`, deviceId: `clerk:${suffix}`, via: "clerk" };
  return null;
}
