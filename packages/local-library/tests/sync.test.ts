import { expect, test } from "bun:test";
import { LocalLibrary, type LocalFile, type LocalIO, type LocalState } from "@flux/local-library/library";
import { connectLibrarySync, progressKey, progressKeys, watchlistKey } from "@flux/local-library/sync";
import type { SyncRecord } from "@flux/sync-client/protocol";

const file = (name: string, relativePath = name): LocalFile => ({ uri: `content://v/${relativePath}`, name, relativePath, size: 1, modified: 1 });

async function fixture(files: LocalFile[], kind: "movies" | "tv" = "movies") {
  let saved: LocalState | null = null;
  const io: LocalIO = { load: async () => saved, save: async (s) => { saved = structuredClone(s); }, walk: async () => files, metadata: async () => null };
  const library = new LocalLibrary(io);
  await library.addRoot({ uri: "content://v", name: "Media", kind });
  const sent: Array<[string, string, unknown]> = [];
  const bridge = connectLibrarySync(library, { record: (k, key, v) => { sent.push([k, key, v]); } });
  return { library, sent, bridge, files: (next: LocalFile[]) => { files.splice(0, files.length, ...next); } };
}

test("user edits become progress and watchlist records keyed by title", async () => {
  const f = await fixture([file("Arrival.2016.mp4")]);
  const record = f.library.state.records[0]!;
  expect(progressKey(record)).toBe("name:movie:arrival:2016");
  await f.library.progress(record.id, 120, 600);
  await f.library.setWatchlist(record.id, true);
  await f.library.clearWatch(record.id);
  expect(f.sent).toEqual([
    ["progress", "name:movie:arrival:2016", { position: 120, duration: 600, played: false }],
    ["watchlist", "name:movie:arrival:2016", true],
    ["progress", "name:movie:arrival:2016", null],
  ]);
});

test("remote records apply without echoing and wait for titles that are not here yet", async () => {
  const files = [file("Show.S01E01.mkv", "Show/Season 01/Show.S01E01.mkv")];
  const f = await fixture(files, "tv");
  const episode = f.library.state.records[0]!;
  expect(progressKey(episode)).toBe("name:tv:show:s1e1");
  expect(watchlistKey(episode)).toBe("name:tv:show");
  await f.bridge.apply([
    { kind: "progress", key: "name:tv:show:s1e1", value: { position: 30, duration: 60, played: false }, updatedAt: 1 },
    { kind: "watchlist", key: "name:tv:show", value: true, updatedAt: 1 },
    { kind: "progress", key: "name:tv:show:s1e2", value: { position: 0, duration: 60, played: true }, updatedAt: 1 },
    { kind: "unknown-kind", key: "x", value: 1, updatedAt: 1 },
  ]);
  expect(f.library.state.records[0]!.card.watch).toMatchObject({ position: 30, percent: 50 });
  expect(f.library.state.records[0]!.watchlist).toBe(true);
  expect(f.sent).toEqual([]);
  expect(f.bridge.deferred).toBe(1);
  // Malformed remote progress is treated as cleared rather than trusted.
  await f.bridge.apply([{ kind: "progress", key: "name:tv:show:s1e1", value: { position: "x" }, updatedAt: 2 }]);
  expect(f.library.state.records[0]!.card.watch).toBeNull();
  // Episode 2 arrives in a later scan and picks up the deferred state.
  f.files([...files, file("Show.S01E02.mkv", "Show/Season 01/Show.S01E02.mkv")]);
  await f.library.scan();
  await new Promise((r) => setTimeout(r, 1700));
  const second = f.library.state.records.find((r) => r.card.episodeNumber === 2)!;
  expect(second.card.watch?.played).toBe(true);
  expect(f.bridge.deferred).toBe(0);
  f.bridge.dispose();
});

test("seed queues existing state once per title", async () => {
  const f = await fixture([file("Arrival.2016.mp4"), file("Heat.1995.mkv")]);
  await f.library.progress(f.library.state.records[0]!.id, 10, 100);
  await f.library.setWatchlist(f.library.state.records[1]!.id, true);
  f.sent.length = 0;
  expect(f.bridge.seed()).toBe(2);
  expect(f.sent.map(([kind]) => kind).sort()).toEqual(["progress", "watchlist"]);
});

test("saveSerialized receives one JSON string per record and the header", async () => {
  let header = "";
  let records = new Map<number, string>();
  const io: LocalIO = {
    load: async () => null, save: async () => { throw new Error("fast path expected"); },
    saveSerialized: async (h, r) => { header = h; records = r; },
    walk: async () => [file("Arrival.2016.mp4")], metadata: async () => null,
  };
  const library = new LocalLibrary(io);
  await library.addRoot({ uri: "content://v", name: "Media", kind: "movies" });
  const id = library.state.records[0]!.id;
  await library.progress(id, 5, 50);
  expect(JSON.parse(header).roots).toHaveLength(1);
  expect(JSON.parse(header).records).toBeUndefined();
  expect(JSON.parse(records.get(id)!).card.watch.position).toBe(5);
});

test("a TMDB-matched title syncs under its name key too, and either key lands", async () => {
  const f = await fixture([file("Arrival.2016.mp4"), file("Heat.1995.mkv")]);
  const [arrival, heat] = f.library.state.records as [any, any];
  arrival.tmdbId = 329865;
  expect(progressKeys(arrival)).toEqual(["tmdb:movie:329865", "name:movie:arrival:2016"]);
  await f.library.progress(arrival.id, 60, 600);
  expect(f.sent.map(([, key]) => key)).toEqual(["tmdb:movie:329865", "name:movie:arrival:2016"]);
  // An unmatched device sends only the name key; this matched one still applies it.
  await f.bridge.apply([{ kind: "watchlist", key: "name:movie:heat:1995", value: true, updatedAt: Date.now() + 1000 }]);
  expect(heat.watchlist).toBe(true);
  heat.tmdbId = 949;
  await f.bridge.apply([{ kind: "watchlist", key: "tmdb:movie:949", value: null, deleted: true, updatedAt: Date.now() + 2000 }]);
  expect(heat.watchlist).toBe(false);
});

test("conflicts: newest record wins, and older remote edits never undo a newer local one", async () => {
  const f = await fixture([file("Arrival.2016.mp4")]);
  const record = f.library.state.records[0] as any;
  record.tmdbId = 329865;
  const now = Date.now();
  // Two records for the same title (both keys) in one batch: the newer one applies.
  await f.bridge.apply([
    { kind: "progress", key: "tmdb:movie:329865", value: { position: 100, duration: 600, played: false }, updatedAt: now - 5000 },
    { kind: "progress", key: "name:movie:arrival:2016", value: { position: 300, duration: 600, played: false }, updatedAt: now - 1000 },
  ]);
  expect(record.card.watch.position).toBe(300);
  // A local edit, then a stale remote record from before it: ignored.
  await f.library.progress(record.id, 450, 600);
  await f.bridge.apply([{ kind: "progress", key: "tmdb:movie:329865", value: { position: 10, duration: 600, played: false }, updatedAt: now - 500 }]);
  expect(record.card.watch.position).toBe(450);
  // A later remote edit wins.
  await f.bridge.apply([{ kind: "progress", key: "tmdb:movie:329865", value: { position: 600, duration: 600, played: true }, updatedAt: Date.now() + 1000 }]);
  expect(record.card.watch.played).toBe(true);
});

test("seed sends real edit times, and unknown history loses to any known edit", async () => {
  let saved: LocalState | null = null;
  const io: LocalIO = { load: async () => saved, save: async (s) => { saved = structuredClone(s); }, walk: async () => [file("Arrival.2016.mp4"), file("Heat.1995.mkv")], metadata: async () => null };
  const library = new LocalLibrary(io);
  await library.addRoot({ uri: "content://v", name: "Media", kind: "movies" });
  const sent: Array<[string, string, unknown, number | undefined]> = [];
  const bridge = connectLibrarySync(library, { record: (k, key, v, at) => { sent.push([k, key, v, at]); } });
  await library.progress(library.state.records[0]!.id, 10, 100);
  const editedAt = library.state.records[0]!.watchAt!;
  library.state.records[1]!.card.watch = { position: 5, duration: 100, played: false, percent: 5 };
  sent.length = 0;
  expect(bridge.seed()).toBe(2);
  expect(sent).toContainEqual(["progress", "name:movie:arrival:2016", { position: 10, duration: 100, played: false }, editedAt]);
  expect(sent).toContainEqual(["progress", "name:movie:heat:1995", { position: 5, duration: 100, played: false }, 1]);
});

test("records for titles not here yet survive a restart", async () => {
  let stored: SyncRecord[] | null = null;
  const store = { load: async () => stored, save: async (records: SyncRecord[]) => { stored = records; } };
  const files = [file("Arrival.2016.mp4")];
  const f = await fixture(files);
  const bridge = connectLibrarySync(f.library, { record: () => {} }, { deferred: store });
  await bridge.ready();
  await bridge.apply([{ kind: "progress", key: "name:movie:heat:1995", value: { position: 0, duration: 100, played: true }, updatedAt: 5 }]);
  bridge.dispose();
  expect(stored).toHaveLength(1);
  // Next launch: the file has arrived; the parked record applies on start.
  f.files([...files, file("Heat.1995.mkv")]);
  await f.library.scan();
  const next = connectLibrarySync(f.library, { record: () => {} }, { deferred: store });
  await next.ready();
  expect(f.library.state.records.find((r) => r.card.name === "Heat")!.card.watch?.played).toBe(true);
  expect(next.deferred).toBe(0);
  next.dispose();
});
