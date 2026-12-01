import { expect, test } from "bun:test";
import { SyncClient, type FetchLike } from "@flux/sync-client/client";
import { SyncEngine, type SyncEngineState } from "@flux/sync-client/engine";
import type { SyncRequest, SyncResponse } from "@flux/sync-client/protocol";

function fake(handler: (request: SyncRequest) => Partial<SyncResponse>, during?: () => void) {
  const requests: SyncRequest[] = [];
  const fetcher: FetchLike = async (_url, init) => {
    const request = JSON.parse(init!.body!) as SyncRequest;
    requests.push(request);
    if (requests.length === 1) during?.();
    const response = { cursor: "1", changes: [], accepted: request.changes.length, more: false, serverTime: Date.now(), ...handler(request) };
    return new Response(JSON.stringify(response), { status: 200 });
  };
  return { requests, client: new SyncClient({ baseUrl: "https://sync.test", token: "token-0123456789abcdef", fetch: fetcher }) };
}

test("outbox coalesces repeated writes and survives restarts", async () => {
  let saved: SyncEngineState | null = null;
  const store = { load: async () => saved, save: async (state: SyncEngineState) => { saved = state; } };
  const { client, requests } = fake(() => ({}));
  const first = new SyncEngine({ client, store, apply: () => {}, intervalMs: 0 });
  for (let i = 0; i < 100; i++) first.record("progress", "tmdb:movie:1", { position: i, duration: 100, played: false });
  expect(first.status.pending).toBe(1);
  await new Promise((r) => setTimeout(r, 5));
  expect(saved!.outbox).toHaveLength(1);
  const second = new SyncEngine({ client, store, apply: () => {}, intervalMs: 0 });
  await second.start();
  expect(requests).toHaveLength(1);
  expect(requests[0]!.changes).toHaveLength(1);
  expect((requests[0]!.changes[0]!.value as { position: number }).position).toBe(99);
  expect(second.status.pending).toBe(0);
  second.stop();
});

test("pending local writes beat older remote changes; newer remote changes apply", async () => {
  const applied: string[] = [];
  let engine: SyncEngine;
  // Written while the first request is out: still pending when changes arrive.
  const { client } = fake(() => ({ changes: [
    { kind: "flags", key: "a", value: { watchlist: false }, updatedAt: 1, deviceId: "x" },
    { kind: "flags", key: "b", value: { watchlist: true }, updatedAt: Date.now() + 60_000, deviceId: "x" },
  ] }), () => engine.record("flags", "a", { watchlist: true }));
  engine = new SyncEngine({ client, store: { load: async () => null, save: async () => {} },
    apply: (records) => { applied.push(...records.map((r) => r.key)); }, intervalMs: 0, maxPages: 1 });
  await engine.start();
  expect(applied).toEqual(["b"]);
  expect(engine.status.pending).toBe(1);
  engine.stop();
});

test("follows `more` pages and corrects clock skew", async () => {
  let page = 0;
  const { client, requests } = fake(() => ({ more: ++page < 3, cursor: String(page), serverTime: Date.now() + 3600_000 }));
  const engine = new SyncEngine({ client, store: { load: async () => null, save: async () => {} }, apply: () => {}, intervalMs: 0 });
  await engine.start();
  expect(requests.map((r) => r.cursor)).toEqual([null, "1", "2"]);
  expect(engine.clock() - Date.now()).toBeGreaterThan(3500_000);
  engine.stop();
});

test("seeded history keeps its real edit time and never replaces a pending edit", async () => {
  const { client, requests } = fake(() => ({}));
  const engine = new SyncEngine({ client, store: { load: async () => null, save: async () => {} }, apply: () => {}, intervalMs: 0 });
  engine.record("progress", "tmdb:movie:1", { position: 1, duration: 10, played: false }, 1234);
  engine.record("watchlist", "tmdb:movie:2", true);
  engine.record("watchlist", "tmdb:movie:2", null, 5);
  await engine.start();
  const sent = requests[0]!.changes;
  expect(sent.find((c) => c.key === "tmdb:movie:1")!.updatedAt).toBe(1234);
  expect(sent.find((c) => c.key === "tmdb:movie:2")).toMatchObject({ value: true });
  engine.stop();
});
