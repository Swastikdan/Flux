/**
 * Flux Sync as a standalone server: the same worker code, with a SQLite file
 * instead of D1. Runs anywhere Bun does — Docker, a VPS, a Raspberry Pi.
 *
 *   bun run start                 # or: docker compose up -d
 *
 * Settings are environment variables (see README → Self-host with Docker):
 *   PORT, DATA_DIR, PUBLIC_URL, TRUST_PROXY, SERVICE_NAME,
 *   CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY, CLERK_PROXY, CLERK_ISSUER,
 *   CLERK_JWKS_URL, CLERK_AUTHORIZED_PARTIES, SYNC_TOKENS, ALLOWED_ORIGINS,
 *   RATE_LIMIT_PER_MINUTE
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import worker from "./index";
import type { Env, RateLimiter } from "./env";
import { sqliteD1 } from "./sqlite-d1";

const port = Number(process.env.PORT || 8787);
const dataDir = process.env.DATA_DIR || join(process.cwd(), "data");
mkdirSync(dataDir, { recursive: true });
const publicUrl = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "") || null;
const trustProxy = process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1";

/** Fixed-window limiter, per key, in memory (one process). */
function memoryLimiter(perMinute: number): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  setInterval(() => {
    const cutoff = Date.now() - 60_000;
    for (const [key, window] of windows) if (window.start < cutoff) windows.delete(key);
  }, 60_000).unref?.();
  return {
    async limit({ key }) {
      const now = Date.now();
      const window = windows.get(key);
      if (!window || now - window.start >= 60_000) {
        windows.set(key, { start: now, count: 1 });
        return { success: true };
      }
      window.count += 1;
      return { success: window.count <= perMinute };
    },
  };
}

const optional = (name: string) => process.env[name]?.trim() || undefined;
const perMinute = Number(process.env.RATE_LIMIT_PER_MINUTE || 120);

const env: Env = {
  DB: sqliteD1(join(dataDir, "flux-sync.sqlite")),
  SERVICE_NAME: optional("SERVICE_NAME") ?? "Flux Sync",
  CLERK_PUBLISHABLE_KEY: optional("CLERK_PUBLISHABLE_KEY"),
  CLERK_SECRET_KEY: optional("CLERK_SECRET_KEY"),
  CLERK_PROXY: optional("CLERK_PROXY"),
  CLERK_ISSUER: optional("CLERK_ISSUER"),
  CLERK_JWKS_URL: optional("CLERK_JWKS_URL"),
  CLERK_AUTHORIZED_PARTIES: optional("CLERK_AUTHORIZED_PARTIES"),
  SYNC_TOKENS: optional("SYNC_TOKENS"),
  ALLOWED_ORIGINS: optional("ALLOWED_ORIGINS") ?? "*",
  RATE_LIMIT: perMinute > 0 ? memoryLimiter(perMinute) : undefined,
};

if (!env.CLERK_PUBLISHABLE_KEY && !env.SYNC_TOKENS) {
  console.warn("flux-sync: neither CLERK_PUBLISHABLE_KEY nor SYNC_TOKENS is set, so nobody can sign in.");
}

const server = Bun.serve({
  port,
  hostname: process.env.HOST || "0.0.0.0",
  async fetch(request, server) {
    const incoming = new URL(request.url);
    // Behind a reverse proxy the public address is not the one Bun sees, and
    // device sign-in links must point at the public one.
    const url = publicUrl ? new URL(`${publicUrl}${incoming.pathname}${incoming.search}`) : incoming;
    const headers = new Headers(request.headers);
    const forwarded = trustProxy ? request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() : null;
    headers.set("CF-Connecting-IP", forwarded || server.requestIP(request)?.address || "unknown");
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    const forwardedRequest = new Request(url, { method: request.method, headers, body });
    return worker.fetch(forwardedRequest, env, { waitUntil: (promise) => void promise.catch(() => {}) });
  },
});

console.log(`flux-sync: listening on http://${server.hostname}:${server.port}${publicUrl ? ` (public ${publicUrl})` : ""}, data in ${dataDir}`);
