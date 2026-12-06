import { expect, test } from "bun:test";
import {
  normalizeProgress,
  ProgressCoordinator,
  ProgressQueue,
  type Progress,
} from "@/core/client/progress-queue";
import { serverItemId } from "@/core/server/ids";

const base = (patch: Partial<Progress> = {}): Progress => ({
  itemId: 1,
  position: 30,
  duration: 600,
  played: false,
  updatedAt: 1,
  ...patch,
});

test("progress is clamped to a usable position and duration", () => {
  expect(normalizeProgress(base({ position: -12 })).position).toBe(0);
  expect(normalizeProgress(base({ position: 900 })).position).toBe(600);
  expect(normalizeProgress(base({ position: 120, duration: 0 })).duration).toBe(
    undefined,
  );
  expect(normalizeProgress(base({ position: Number.NaN })).position).toBe(0);
  expect(normalizeProgress(base({ position: 590, played: false })).played).toBe(
    true,
  );
});

test("playback ticks coalesce into one device write", async () => {
  let stored: Progress[] = [];
  let writes = 0;
  const queue = new ProgressQueue(
    {
      load: async () => [],
      save: async (values) => {
        writes += 1;
        stored = values;
      },
    },
    { persistDelayMs: 25, maxPersistDelayMs: 80 },
  );
  await queue.record(base({ position: 10 }));
  await queue.record(base({ position: 20 }));
  await queue.record(base({ position: 30 }));
  expect(writes).toBe(0);
  expect(queue.latest(1)?.position).toBe(30);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(writes).toBe(1);
  expect(stored[0]?.position).toBe(30);
});

test("a long playback run still reaches disk at the max delay", async () => {
  let writes = 0;
  const queue = new ProgressQueue(
    {
      load: async () => [],
      save: async () => {
        writes += 1;
      },
    },
    { persistDelayMs: 50, maxPersistDelayMs: 90 },
  );
  const ticker = setInterval(() => {
    void queue.record(base({ updatedAt: Date.now() }));
  }, 10);
  await new Promise((resolve) => setTimeout(resolve, 140));
  clearInterval(ticker);
  expect(writes).toBeGreaterThanOrEqual(1);
  await queue.flushLocal();
});

test("flushLocal persists immediately and forget removes the record", async () => {
  let stored: Progress[] = [];
  const queue = new ProgressQueue(
    {
      load: async () => [],
      save: async (values) => {
        stored = values;
      },
    },
    { persistDelayMs: 10_000, maxPersistDelayMs: 10_000 },
  );
  await queue.record(base());
  expect(stored).toEqual([]);
  await queue.flushLocal();
  expect(stored[0]?.itemId).toBe(1);
  await queue.forget(1);
  expect(queue.latest(1)).toBeUndefined();
  expect(stored).toEqual([]);
});

test("concurrent flushes share one network pass", async () => {
  let calls = 0;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = new ProgressQueue(
    { load: async () => [], save: async () => {} },
    { persistDelayMs: 0, maxPersistDelayMs: 0 },
  );
  await queue.record(base());
  const api = {
    progress: async () => {
      calls += 1;
      await blocked;
      return { ok: true };
    },
  } as never;
  const first = queue.flush(api);
  const second = queue.flush(api);
  expect(second).toBe(first);
  release();
  await first;
  expect(calls).toBe(1);
});

test("replay persists acknowledged history together and leaves failed items pending", async () => {
  const values = [base({ itemId: 1 }), base({ itemId: 2 }), base({ itemId: 3 })];
  let saved: Progress[][] = [];
  const queue = new ProgressQueue({
    load: async () => values,
    save: async records => { saved.push(records); },
  });
  const api = {
    progress: async (id: number) => {
      if (id === 3) throw new Error("Connection lost");
      return { ok: true };
    },
  } as never;
  await expect(queue.flush(api)).rejects.toThrow("Connection lost");
  expect(saved.map(history => history.map(item => item.synced ?? false))).toEqual([[true, true, false]]);
  const retried: number[] = [];
  saved = [];
  await queue.flush({
    progress: async (id: number) => {
      retried.push(id);
      return { ok: true };
    },
  } as never);
  expect(retried).toEqual([3]);
  expect(saved.map(history => history.map(item => item.synced))).toEqual([[true, true, true]]);
});

test("coordinator replays progress only to its verified owning catalogs", async () => {
  const remoteId = serverItemId(1);
  const device = new ProgressQueue({ load: async () => [base()], save: async () => {} });
  const server = new ProgressQueue({
    load: async () => [base({ itemId: remoteId })],
    save: async () => {},
  });
  const calls: string[] = [];
  const catalog = (source: string) => ({
    progress: async (id: number) => {
      calls.push(`${source}:${id}`);
      return { ok: true };
    },
  }) as never;
  await new ProgressCoordinator(device, server, catalog("device"), null).flush(catalog("current view"));
  expect(calls).toEqual(["device:1"]);
  await new ProgressCoordinator(device, server, catalog("device"), catalog("server")).flush(catalog("current view"));
  expect(calls).toEqual(["device:1", `server:${remoteId}`]);
});
