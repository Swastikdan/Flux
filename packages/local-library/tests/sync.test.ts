import { expect, test } from "bun:test";
import { LocalLibrary, type LocalFile, type LocalIO, type LocalState } from "@flux/local-library/library";
import { connectLibrarySync, progressKey, watchlistKey } from "@flux/local-library/sync";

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
