/** Request and response helpers shared by every route. */
import type { Env } from "@/env";

const MAX_BODY = 1024 * 1024;

/** Thrown by handlers; the router turns it into `{ error }` with this status. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** CORS headers for an allowed browser origin (`ALLOWED_ORIGINS`), else none. */
export function corsHeaders(request: Request, env: Env): Record<string, string> {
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

export function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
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

/** Parses a JSON object body of at most 1 MiB. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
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

/** Applies the optional `RATE_LIMIT` binding; a no-op when it is not configured. */
export async function limit(env: Env, key: string) {
  if (!env.RATE_LIMIT) return;
  const { success } = await env.RATE_LIMIT.limit({ key });
  if (!success) throw new HttpError(429, "Too many requests. Try again shortly.");
}

export function clientIp(request: Request) {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

/** Inserts the user's sequence row if missing (a statement for `DB.batch`). */
export function ensureUser(env: Env, userId: string) {
  return env.DB.prepare("INSERT OR IGNORE INTO users (id, seq, created_at) VALUES (?, 0, ?)").bind(userId, Date.now());
}
