import { beforeAll, expect, test } from "bun:test";
import worker from "../src/index";
import { base64url, primeJwks } from "../src/auth";
import type { Env } from "../src/env";
import { memoryD1 } from "./d1-shim";
import { SyncClient, type FetchLike } from "../../../packages/sync-client/src/client";
import { SyncEngine, type SyncEngineState } from "../../../packages/sync-client/src/engine";
import type { SyncRecord, SyncResponse } from "../../../packages/sync-client/src/protocol";

const host = "test.clerk.accounts.dev";
const publishableKey = `pk_test_${btoa(`${host}$`)}`;
const issuer = `https://${host}`;
const alice = "alice-token-0123456789abcdef";
const bob = "bob-token-0123456789abcdef00";
let keys: CryptoKeyPair;

beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  primeJwks(`${issuer}/.well-known/jwks.json`, [{ ...jwk, kid: "k1", kty: "RSA" } as never]);
});

async function clerkJwt(claims: Record<string, unknown> = {}) {
  const enc = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: "RS256", kid: "k1", typ: "JWT" })}.${enc({ sub: "user_1", iss: issuer, exp: now + 60, nbf: now - 5, ...claims })}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(body));
  return `${body}.${base64url(new Uint8Array(signature))}`;
}

function setup(extra: Partial<Env> = {}) {
  const env: Env = { DB: memoryD1(), CLERK_PUBLISHABLE_KEY: publishableKey, SYNC_TOKENS: `alice:${alice},bob:${bob},weak:short`, ...extra };
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await worker.fetch(new Request(`https://sync.test${path}`, {
      method, headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json().catch(() => null) as any, headers: response.headers };
  };
  const as = (token: string, device = "device-aaaa") => ({ Authorization: `Bearer ${token}`, "Flux-Device-Id": device });
  return { env, call, as };
}

const rec = (key: string, value: unknown, updatedAt: number, extra: Partial<SyncRecord> = {}): SyncRecord =>
  ({ kind: "progress", key, value, updatedAt, ...extra });

test("info advertises the configured sign-in methods", async () => {
  const { call } = setup();
  const info = await call("GET", "/v1/info");
  expect(info.status).toBe(200);
  expect(info.body.auth).toEqual(["device", "clerk", "token"]);
  expect(info.body.linkUrl).toBe("https://sync.test/link");
  const bare = await setup({ CLERK_PUBLISHABLE_KEY: "", SYNC_TOKENS: "" }).call("GET", "/v1/info");
  expect(bare.body.auth).toEqual([]);
});

test("rejects missing, unknown and weak credentials", async () => {
  const { call, as } = setup();
  expect((await call("POST", "/v1/sync", { cursor: null, changes: [] })).status).toBe(401);
  expect((await call("POST", "/v1/sync", { cursor: null, changes: [] }, as("not-a-real-token-at-all"))).status).toBe(401);
  expect((await call("POST", "/v1/sync", { cursor: null, changes: [] }, as("short"))).status).toBe(401);
});

test("two devices converge with last-writer-wins and tombstones", async () => {
  const { call, as } = setup();
  const first = await call("POST", "/v1/sync", { cursor: null, changes: [rec("tmdb:movie:1", { position: 10, duration: 100, played: false }, 1000)] }, as(alice, "phone-0001"));
  expect(first.status).toBe(200);
  expect(first.body.accepted).toBe(1);
  expect(first.body.changes).toEqual([]);

  const tv = await call("POST", "/v1/sync", { cursor: null, changes: [] }, as(alice, "tv-00000001"));
  expect(tv.body.changes).toHaveLength(1);
  expect(tv.body.changes[0]).toMatchObject({ key: "tmdb:movie:1", value: { position: 10 }, updatedAt: 1000 });

  // A stale write from the TV loses, and the winner comes back to it.
  const stale = await call("POST", "/v1/sync", { cursor: tv.body.cursor, changes: [rec("tmdb:movie:1", { position: 5, duration: 100, played: false }, 900)] }, as(alice, "tv-00000001"));
  expect(stale.body.accepted).toBe(0);
  expect(stale.body.changes[0]).toMatchObject({ value: { position: 10 } });

  // A newer tombstone wins.
  const removed = await call("POST", "/v1/sync", { cursor: stale.body.cursor, changes: [rec("tmdb:movie:1", null, 2000, { deleted: true })] }, as(alice, "tv-00000001"));
  expect(removed.body.accepted).toBe(1);
  const phone = await call("POST", "/v1/sync", { cursor: first.body.cursor, changes: [] }, as(alice, "phone-0001"));
  expect(phone.body.changes).toEqual([expect.objectContaining({ key: "tmdb:movie:1", deleted: true, value: null })]);

  // Users are isolated.
  const other = await call("POST", "/v1/sync", { cursor: null, changes: [] }, as(bob, "bob-device1"));
  expect(other.body.changes).toEqual([]);
});

test("pagination walks every change exactly once", async () => {
  const { call, as } = setup();
  const changes = Array.from({ length: 30 }, (_, i) => rec(`tmdb:tv:9:s1e${i + 1}`, { position: i, duration: 50, played: false }, 1000 + i));
  await call("POST", "/v1/sync", { cursor: null, changes }, as(alice, "writer-0001"));
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const res = await call("POST", "/v1/sync", { cursor, changes: [], limit: 7 }, as(alice, "reader-0001"));
    seen.push(...res.body.changes.map((c: SyncRecord) => c.key));
    cursor = res.body.cursor;
    if (!res.body.more) break;
  }
  expect(seen).toHaveLength(30);
  expect(new Set(seen).size).toBe(30);
});

test("validates request shape and limits", async () => {
  const { call, as } = setup();
  expect((await call("POST", "/v1/sync", "{nope", as(alice))).status).toBe(400);
  expect((await call("POST", "/v1/sync", { cursor: "abc", changes: [] }, as(alice))).status).toBe(400);
  const many = Array.from({ length: 501 }, (_, i) => rec(`k${i}`, 1, 1000));
  expect((await call("POST", "/v1/sync", { cursor: null, changes: many }, as(alice))).status).toBe(413);
  // Invalid records are skipped, valid ones in the same batch still land.
  const mixed = await call("POST", "/v1/sync", { cursor: null, changes: [
    { kind: "BAD KIND", key: "x", value: 1, updatedAt: 1 }, { kind: "pref", key: "", value: 1, updatedAt: 1 },
    { kind: "pref", key: "big", value: "x".repeat(20000), updatedAt: 1 }, rec("ok", 1, 1),
  ] }, as(alice));
  expect(mixed.body.accepted).toBe(1);
  // Far-future clocks are clamped.
  await call("POST", "/v1/sync", { cursor: null, changes: [rec("future", 1, Date.now() + 365 * 86400_000)] }, as(alice));
  const pulled = await call("POST", "/v1/sync", { cursor: null, changes: [] }, as(alice, "another-device"));
  const future = pulled.body.changes.find((c: SyncRecord) => c.key === "future");
  expect(future.updatedAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1000);
});

test("device link: start, approve with Clerk, mint once, revoke", async () => {
  const { call, as } = setup();
  const start = await call("POST", "/v1/device/start", { name: "Living room TV" });
  expect(start.status).toBe(200);
  expect(start.body.userCode).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
  expect(start.body.verificationUriComplete).toContain("/link?code=");
  expect((await call("POST", "/v1/device/token", { deviceCode: start.body.deviceCode })).status).toBe(428);

  // A device token or static token cannot approve; an expired / foreign JWT cannot either.
  expect((await call("POST", "/v1/device/approve", { userCode: start.body.userCode }, as(alice))).status).toBe(401);
  const expired = await clerkJwt({ exp: Math.floor(Date.now() / 1000) - 600 });
  expect((await call("POST", "/v1/device/approve", { userCode: start.body.userCode }, { Authorization: `Bearer ${expired}` })).status).toBe(401);
  const foreign = await clerkJwt({ iss: "https://evil.example" });
  expect((await call("POST", "/v1/device/approve", { userCode: start.body.userCode }, { Authorization: `Bearer ${foreign}` })).status).toBe(401);

  const jwt = await clerkJwt();
  const approve = await call("POST", "/v1/device/approve", { userCode: start.body.userCode.toLowerCase().replace("-", "") }, { Authorization: `Bearer ${jwt}` });
  expect(approve.status).toBe(200);
  expect(approve.body.name).toBe("Living room TV");
  expect((await call("POST", "/v1/device/approve", { userCode: start.body.userCode }, { Authorization: `Bearer ${jwt}` })).status).toBe(404);

  const minted = await call("POST", "/v1/device/token", { deviceCode: start.body.deviceCode });
  expect(minted.status).toBe(200);
  expect(minted.body.token).toStartWith("fxs_");
  expect(minted.body.userId).toBe("clerk:user_1");
  expect((await call("POST", "/v1/device/token", { deviceCode: start.body.deviceCode })).status).toBe(410);

  const device = { Authorization: `Bearer ${minted.body.token}` };
  const synced = await call("POST", "/v1/sync", { cursor: null, changes: [rec("tmdb:movie:5", { position: 1, duration: 2, played: false }, 5)] }, device);
  expect(synced.body.accepted).toBe(1);

  // The web client can use its Clerk session directly and sees the same account.
  const web = await call("POST", "/v1/sync", { cursor: null, changes: [] }, { Authorization: `Bearer ${jwt}`, "Flux-Device-Id": "browser-001" });
  expect(web.body.changes[0].key).toBe("tmdb:movie:5");

  const list = await call("GET", "/v1/devices", undefined, device);
  expect(list.body.devices).toEqual([expect.objectContaining({ name: "Living room TV", current: true })]);
  expect((await call("DELETE", "/v1/devices/current", undefined, device)).status).toBe(200);
  expect((await call("POST", "/v1/sync", { cursor: null, changes: [] }, device)).status).toBe(401);
});

test("account deletion wipes the user's data", async () => {
  const { call, as, env } = setup();
  await call("POST", "/v1/sync", { cursor: null, changes: [rec("a", 1, 1)] }, as(alice));
  expect((await call("DELETE", "/v1/account", undefined, as(alice))).status).toBe(200);
  const sqlite = (env.DB as ReturnType<typeof memoryD1>).sqlite;
  expect(sqlite.query("SELECT COUNT(*) AS n FROM records").get()).toEqual({ n: 0 });
});

test("CORS preflight honours the allow-list", async () => {
  const { env } = setup({ ALLOWED_ORIGINS: "https://app.example" });
  const ok = await worker.fetch(new Request("https://sync.test/v1/sync", { method: "OPTIONS", headers: { Origin: "https://app.example" } }), env);
  expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example");
  const no = await worker.fetch(new Request("https://sync.test/v1/sync", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), env);
  expect(no.headers.get("Access-Control-Allow-Origin")).toBeNull();
});

test("link page ships a strict CSP with a nonce", async () => {
  const { env } = setup();
  const page = await worker.fetch(new Request("https://sync.test/link?code=ABCD-EFGH"), env);
  expect(page.status).toBe(200);
  const csp = page.headers.get("Content-Security-Policy")!;
  expect(csp).toContain("frame-ancestors 'none'");
  const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
  expect(await page.text()).toContain(`nonce="${nonce}"`);
});

test("SyncEngine round-trips through the worker", async () => {
  const { env } = setup();
  const fetcher: FetchLike = async (url, init) => {
    const response = await worker.fetch(new Request(url, init as RequestInit), env);
    return response;
  };
  const make = (device: string) => {
    let saved: SyncEngineState | null = null;
    const applied: SyncRecord[] = [];
    const engine = new SyncEngine({
      client: new SyncClient({ baseUrl: "https://sync.test", token: alice, deviceId: device, fetch: fetcher }),
      store: { load: async () => saved, save: async (state) => { saved = state; } },
      apply: (records) => { applied.push(...records); },
      pushDelayMs: 1, intervalMs: 0,
    });
    return { engine, applied, saved: () => saved };
  };
  const phone = make("phone-engine");
  const tv = make("tv-engine-01");
  phone.engine.record("progress", "tmdb:movie:7", { position: 1, duration: 10, played: false });
  phone.engine.record("progress", "tmdb:movie:7", { position: 2, duration: 10, played: false });
  phone.engine.record("watchlist", "tmdb:movie:7", true);
  expect(phone.engine.status.pending).toBe(2);
  phone.engine.start();
  await phone.engine.syncNow();
  expect(phone.engine.status.pending).toBe(0);
  expect(phone.engine.status.phase).toBe("idle");
  tv.engine.start();
  await tv.engine.syncNow();
  expect(tv.applied.map((r) => [r.kind, (r.value as { position?: number }).position ?? null]).sort())
    .toEqual([["progress", 2], ["watchlist", null]]);
  expect(tv.saved()?.cursor).toBeTruthy();
  phone.engine.stop();
  tv.engine.stop();
});

test("SyncEngine stops on revoked credentials and backs off on outages", async () => {
  let calls = 0;
  const down: FetchLike = async () => { calls++; throw new TypeError("network down"); };
  const engine = new SyncEngine({
    client: new SyncClient({ baseUrl: "https://sync.test", token: alice, fetch: down }),
    store: { load: async () => null, save: async () => {} }, apply: () => {}, intervalMs: 0,
  });
  engine.start();
  await engine.syncNow();
  expect(engine.status.phase).toBe("offline");
  expect(engine.status.nextAttemptAt).toBeGreaterThan(Date.now());
  engine.stop();
  const denied: FetchLike = async () => new Response(JSON.stringify({ error: "nope" }), { status: 401 });
  const revoked = new SyncEngine({
    client: new SyncClient({ baseUrl: "https://sync.test", token: alice, fetch: denied }),
    store: { load: async () => null, save: async () => {} }, apply: () => {}, intervalMs: 0,
  });
  revoked.start();
  await revoked.syncNow();
  expect(revoked.status.phase).toBe("unauthorized");
  expect(calls).toBeGreaterThan(0);
  const _unused: SyncResponse | null = null;
  void _unused;
});
