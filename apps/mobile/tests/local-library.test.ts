import { describe, expect, test } from "bun:test";
import type { SkipSegments } from "@flux/api-client/types";
import {
  LocalLibrary,
  localFileKey,
  localSegments,
  parseLocalName,
  type LocalFile,
  type LocalIO,
  type LocalState,
} from "@flux/local-library/library";
import { ProgressQueue } from "@/core/client/progress-queue";
import { LocalApi } from "@/core/library/local-api";
import {
  applyEpisodeAction,
  applyTitleAction,
} from "@/features/catalog/lib/title-actions";
const file = (name = "Arrival.2016.mp4", size = 100): LocalFile => ({
  uri: `content://videos/${name}`, name, relativePath: name, size, modified: size,
});
function fixture() {
  let files = [file()];
  let unavailable = false;
  let saved: LocalState | null = null;
  const io: LocalIO = {
    load: async () => saved,
    save: async state => { saved = structuredClone(state); },
    walk: async () => { if (unavailable) throw Error("permission denied"); return files; },
    metadata: async () => null,
  };
  const library = new LocalLibrary(io);
  return { library, io, files: (next: LocalFile[]) => files = next,
    unavailable: (next: boolean) => unavailable = next, saved: () => saved };
}
const root = { uri: "content://videos", name: "Movies", kind: "movies" as const };
describe("device library", () => {
  test("indexes offline, preserves identity and watch progress across changes and restart", async () => {
    const f = fixture();
    await f.library.addRoot(root);
    const record = f.library.state.records[0]!;
    expect(record.card.name).toBe("Arrival");
    expect(record.card.year).toBe(2016);
    await f.library.progress(record.id, 120, 600);
    f.files([file(undefined, 200)]);
    await f.library.scan();
    expect(f.library.record(record.id).file.size).toBe(200);
    const restored = new LocalLibrary(f.io);
    await restored.restore();
    expect(restored.record(record.id).card.watch?.position).toBe(120);
    expect(restored.record(record.id).card.watch?.percent).toBe(20);
  });
  test("an incomplete folder walk keeps cached files; a completed walk removes deleted files", async () => {
    const f = fixture(); await f.library.addRoot(root);
    f.unavailable(true); f.files([]); await f.library.scan();
    expect(f.library.state.records).toHaveLength(1);
    expect(f.library.issues).toHaveLength(1);
    f.unavailable(false); await f.library.scan();
    expect(f.library.state.records).toHaveLength(0);
  });
  test("metadata failure retains filename catalog and existing cached artwork", async () => {
    const f = fixture(); await f.library.addRoot(root);
    const record = f.library.state.records[0]!;
    record.card.poster = "file:///poster.jpg";
    f.io.metadata = async () => { throw Error("offline"); };
    await f.library.scan();
    expect(f.library.cards()[0]!.poster).toBe("file:///poster.jpg");
    expect(f.saved()!.records).toHaveLength(1);
  });
  test("groups and orders local series episodes, keeping series IDs stable", async () => {
    const f = fixture();
    f.files([file("Show/Season 01/Show.S01E02.mkv"), file("Show/Season 01/Show.S01E01.mkv")]);
    await f.library.addRoot({ ...root, kind: "tv" });
    const card = f.library.cards()[0]!;
    expect(card.kind).toBe("series"); expect(card.name).toBe("Show");
    expect(f.library.detail(card.id).episodes?.map(c => c.episodeNumber)).toEqual([1,2]);
    await f.library.scan(); expect(f.library.cards()[0]!.id).toBe(card.id);
    await f.library.progress(card.id, 0, null, true);
    expect(f.library.cards()[0]!.watch?.played).toBe(true);
    await f.library.clearWatch(card.id);
    expect(f.library.cards()[0]!.watch).toBeNull();
  });
  test("local search matches the parent series name, not just the episode title", async () => {
    const f = fixture();
    f.files([file("Show/Season 01/Show.S01E01.mkv"), file("Show/Season 01/Show.S01E02.mkv")]);
    await f.library.addRoot({ ...root, kind: "tv" });
    for (const record of f.library.state.records) {
      record.card.name = "Pilot";
      record.card.parentTitle = "Distinct Show";
      record.seriesMetadata = { name: "Distinct Show" };
    }
    const api = new LocalApi(f.library, async () => "", async () => []);
    const found = await api.search("distinct");
    expect(found.episodes).toHaveLength(2);
  });
  test("watch list state persists for movies and series", async () => {
    const f = fixture();
    f.files([
      file("Arrival.2016.mp4"),
      file("Show/Season 01/Show.S01E01.mkv"),
    ]);
    await f.library.addRoot({ ...root, kind: "auto" });
    const movie = f.library.cards().find((card) => card.kind === "movie")!;
    const series = f.library.cards().find((card) => card.kind === "series")!;
    await f.library.setWatchlist(movie.id, true);
    await f.library.setWatchlist(series.id, true);
    expect(
      f.library.cards().find((card) => card.id === movie.id)?.watchlist,
    ).toBe(true);
    expect(f.library.detail(series.id).item.watchlist).toBe(true);
    const restored = new LocalLibrary(f.io);
    await restored.restore();
    expect(
      restored.cards().find((card) => card.id === movie.id)?.watchlist,
    ).toBe(true);
    expect(restored.detail(series.id).item.watchlist).toBe(true);
    await restored.setWatchlist(movie.id, false);
    expect(
      restored.cards().find((card) => card.id === movie.id)?.watchlist,
    ).toBe(false);
  });
  test("concurrent scans share one walk", async () => {
    const f = fixture(); await f.library.addRoot(root);
    let calls = 0;
    f.io.walk = async () => { calls++; await new Promise(r => setTimeout(r, 5)); return [file()]; };
    await Promise.all([f.library.scan(), f.library.scan()]);
    expect(calls).toBe(1);
  });
  test("metadata refresh cannot overwrite newer progress", async () => {
    const f = fixture(); await f.library.addRoot(root);
    const record = f.library.state.records[0]!;
    f.io.metadata = async () => {
      const card = { ...record.card, name: "Arrival (matched)" };
      await f.library.progress(record.id, 77, 600);
      return { card, metadataAt: Date.now() };
    };
    await f.library.scan();
    expect(record.card.name).toBe("Arrival (matched)");
    expect(record.card.watch?.position).toBe(77);
  });
  test("local API lists, searches, resumes and directly plays content URIs without networking", async () => {
    const f = fixture(); await f.library.addRoot(root);
    const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
    expect((await api.home()).rows[0]!.items[0]!.name).toBe("Arrival");
    expect((await api.search("arrival")).titles).toHaveLength(1);
    const id = f.library.state.records[0]!.id;
    await api.progress(id, 90, 600);
    await api.setWatchlist(id, true);
    expect((await api.detail(`local-${id}`)).item.watchlist).toBe(true);
    expect((await api.watchlist()).map((card) => card.id)).toContain(id);
    await api.setWatchlist(id, false);
    expect((await api.detail(`local-${id}`)).item.watchlist).toBe(false);
    expect((await api.watchlist()).map((card) => card.id)).not.toContain(id);
    expect((await api.play(id)).watch?.position).toBe(90);
    expect(api.stream(id)).toBe(file().uri);
    expect((await api.play(id)).path).toBe("direct");
    expect((await api.play(id)).chapters).toEqual([]);
    const withoutChapterReader = new LocalApi(f.library, async () => "", async () => []);
    expect((await withoutChapterReader.play(id)).chapters).toEqual([]);
    const chapters = [{ start: 0, end: 600, label: "Feature" }];
    const chapterApi = new LocalApi(f.library, async () => "", async () => [], async (fileId) => {
      expect(fileId).toBe(id);
      return chapters;
    });
    expect((await chapterApi.play(id)).chapters).toEqual(chapters);
    expect((await api.detail(`local-${id}`)).file?.size).toBe(100);
    await api.clearWatch(id); expect((await api.play(id)).watch).toBeNull();
  });
  test("removing a root only removes its index and does not delete media", async () => {
    const f = fixture(); await f.library.addRoot(root);
    await f.library.removeRoot(root.uri);
    expect(f.library.cards()).toHaveLength(0);
    expect(f.saved()!.roots).toHaveLength(0);
  });
  test("re-identifies an existing 4K movie after a parser update", async () => {
    const f = fixture();
    f.files([file("Movie.Name.4K.mkv")]);
    await f.library.addRoot(root);
    const record = f.library.state.records[0]!;
    const saved = f.saved()!;
    const old = saved.records.find((entry) => entry.id === record.id)!;
    old.card.name = "Movie Name 4K";
    old.card.matchStatus = "unmatched";
    delete old.parserVersion;

    const restored = new LocalLibrary(f.io);
    await restored.restore();
    expect(restored.record(record.id).card.name).toBe("Movie Name");
    expect(restored.record(record.id).parserVersion).toBeGreaterThan(0);
  });
  test("parses episode numbers and explicit movie IDs", () => {
    expect(parseLocalName("Show/Season 2/Show.2x03.mkv", "tv")).toMatchObject({ title: "Show", season: 2, episode: 3 });
    expect(parseLocalName("Arrival (2016) [tmdb-329865].mkv", "movies")).toMatchObject({ title: "Arrival", year: 2016, explicitId: 329865 });
    expect(parseLocalName("2001.A.Space.Odyssey.1968.mkv", "movies")).toMatchObject({ title: "2001 A Space Odyssey", year: 1968 });
    expect(parseLocalName("1917.mkv", "movies")).toMatchObject({ title: "1917", year: null });
    expect(parseLocalName("Spider-Man (2002)/Spider-Man.mkv", "movies")).toMatchObject({ title: "Spider-Man", year: 2002 });
    expect(parseLocalName("ER/Season 02/03.mkv", "tv")).toMatchObject({ title: "ER", season: 2, episode: 3 });
  });
});

test("cached skip markers keep seconds and reject implausible windows for this cut", () => {
  expect(localSegments(null)).toEqual({ intro: null, recap: null, outro: null });
  expect(localSegments({ intro: { start: "1", end: 20 } }).intro).toBeNull();
  expect(localSegments({ intro: { start_ms: 1000, end_ms: 20000 } }, 600).intro).toEqual({ start: 1, end: 20 });
  expect(localSegments({ intro: { start: 1, end: 20 } }, 600).intro).toEqual({ start: 1, end: 20 });
  expect(localSegments({ outro: { start: 100, end: 300 } }, 1200).outro).toBeNull();
  expect(localSegments({ intro: { start: 1, end: 1000 } }, 600).intro).toBeNull();
});

test("imported subtitles persist across restart and metadata publishes without manual refresh", async () => {
  const f = fixture(); await f.library.addRoot(root);
  const id = f.library.state.records[0]!.id;
  await f.library.addSubtitle(id, { track: "file:///private/subtitle.srt", title: "Custom", kind: "sidecar", language: null });
  const restored = new LocalLibrary(f.io); await restored.restore();
  expect(restored.record(id).externalSubtitles?.[0]?.title).toBe("Custom");
  const changes: string[] = [];
  f.library.subscribe(() => changes.push(f.library.record(id).card.name));
  f.io.metadata = async record => ({ card: { ...record.card, name: "Metadata title" }, metadataAt: Date.now() });
  await f.library.scan();
  expect(changes).toContain("Metadata title");
});

test("manually removed titles stay excluded on subsequent scans and restarts", async () => {
  const f=fixture();await f.library.addRoot(root);
  await f.library.removeTitle(f.library.cards()[0]!.id);await f.library.scan();
  expect(f.library.cards()).toHaveLength(0);
  const restored=new LocalLibrary(f.io);await restored.restore();await restored.scan();expect(restored.cards()).toHaveLength(0);
});
test("manual identification preserves progress and season numbering across a series", async () => {
  const f=fixture();f.files([file("Show/Season 01/Show.S01E01.mkv"),file("Show/Season 02/Show.S02E03.mkv")]);
  await f.library.addRoot({...root,kind:"tv"});
  const series=f.library.cards()[0]!;const first=f.library.state.records[0]!;
  await f.library.progress(first.id,100,600);
  await f.library.identify(series.id,{kind:"tv",title:"Correct Show",tmdbId:42,season:1,episode:1});
  expect(f.library.state.records.map(r=>r.tmdbId)).toEqual([42,42]);
  expect(f.library.state.records.map(r=>r.card.seasonNumber)).toEqual([1,2]);
  expect(f.library.state.records[1]!.card.episodeNumber).toBe(3);
  expect(first.card.watch?.position).toBe(100);expect(f.library.cards()[0]!.name).toBe("Correct Show");
});
test("a new season inherits a manually identified series after restart", async () => {
  const f = fixture();
  const first = file("Season 1/01.mkv");
  const second = file("Season 2/Episode 03.mkv");
  f.files([first]);
  await f.library.addRoot({ ...root, kind: "tv" });
  const seriesId = f.library.cards()[0]!.id;
  await f.library.identify(seriesId, { kind: "tv", title: "Correct Show", tmdbId: 42 });

  const restored = new LocalLibrary(f.io);
  await restored.restore();
  f.files([first, second]);
  const hydratedIds: (number | undefined)[] = [];
  f.io.metadata = async (record) => {
    if (record.file.uri === second.uri) hydratedIds.push(record.tmdbId);
    return null;
  };
  await restored.scan();

  expect(hydratedIds).toEqual([42]);
  expect(restored.cards().map((card) => card.id)).toEqual([seriesId]);
  expect(restored.detail(seriesId).episodes?.[1]).toMatchObject({
    seasonNumber: 2,
    episodeNumber: 3,
    parentTitle: "Correct Show",
  });
});

test("later seasons reuse the corrected match for the show folder", async () => {
  const f = fixture();
  const first = file("Lupin/Season 1/Lupin.S01E01.mkv");
  const second = file("Lupin/Lupin Season 2/Disc 1/Episode 02.mkv");
  const third = file("Lupin/Part 3/Lupin - 03.mkv");
  const hydrated: { id: number | undefined; season: number | null | undefined }[] = [];
  f.io.metadata = async (record) => {
    hydrated.push({ id: record.tmdbId, season: record.card.seasonNumber });
    const tmdbId = record.tmdbId ?? 90;
    return { tmdbId, card: { ...record.card, tmdbId, matchStatus: "matched" } };
  };
  f.files([first, second]);
  await f.library.addRoot({ ...root, kind: "tv" });
  const firstRecord = f.library.state.records.find((record) => record.file.uri === first.uri)!;
  await f.library.identify(firstRecord.id, { kind: "tv", title: "Lupin", tmdbId: 42 });
  const correctedSeries = f.library.record(firstRecord.id).card.parentId!;

  hydrated.length = 0;
  f.files([first, second, third]);
  await f.library.scan();

  expect(hydrated).toContainEqual({ id: 42, season: 2 });
  expect(hydrated).toContainEqual({ id: 42, season: 3 });
  expect(f.library.cards().map((card) => card.id)).toEqual([correctedSeries]);
  expect(f.library.detail(correctedSeries).episodes?.map((episode) => episode.episodeNumber))
    .toEqual([1, 2, 3]);
});

test("a movie can be manually reclassified as a TV episode", async () => {
  const f=fixture();await f.library.addRoot(root);const id=f.library.cards()[0]!.id;
  await f.library.identify(id,{kind:"tv",title:"My Show",season:0,episode:2});
  expect(f.library.cards()[0]!.kind).toBe("series");expect(f.library.record(id).card.seasonNumber).toBe(0);
  expect(f.library.detail(f.library.cards()[0]!.id).seasons?.[0]?.number).toBe(0);
});
test("correcting one episode number does not alter its siblings",async()=>{
 const f=fixture();f.files([file("Show/Show.S01E01.mkv"),file("Show/Show.S01E02.mkv")]);
 await f.library.addRoot({...root,kind:"tv"});const [first,second]=f.library.state.records;
 await f.library.identify(first!.id,{kind:"tv",title:"Show",season:0,episode:3});
 expect(first!.card.seasonNumber).toBe(0);expect(first!.card.episodeNumber).toBe(3);
 expect(second!.card.seasonNumber).toBe(1);expect(second!.card.episodeNumber).toBe(2);
});

test("file and folder pickers resolve the same Android document identity",()=>{
 expect(localFileKey("content://provider/tree/primary%3AMovies/document/primary%3AMovies%2FArrival.mkv")).toBe(localFileKey("content://provider/document/primary%3AMovies%2FArrival.mkv"));
});
test("episode filenames are detected even inside a movie folder",async()=>{
 const f=fixture();f.files([file("Show.S01E02.mkv")]);await f.library.addRoot(root);
 expect(f.library.cards()[0]!.kind).toBe("series");expect(f.library.state.records[0]!.card.episodeNumber).toBe(2);
});
test("series cards do not leak an episode label or season number into home and search",async()=>{
 const f=fixture();f.files([file("Show/Show.S01E02.mkv")]);await f.library.addRoot({...root,kind:"tv"});
 const series=f.library.cards()[0]!;expect(series.parentTitle).toBeNull();expect(series.parentPublicId).toBeNull();expect(series.seasonNumber).toBeNull();expect(series.episodeNumber).toBeNull();
});

test("metadata preferences persist and disabled markers suppress cached and network timings", async () => {
  const f = fixture(); await f.library.addRoot(root);
  const r = f.library.state.records[0]!; r.tmdbId = 1;
  let calls = 0;
  f.io.markers = async () => { calls++; return {intro:{start:10,end:40},recap:null,outro:null}; };
  await f.library.updateMetadataSettings({ language:"hi-IN", region:"IN", posterSize:"w500", markersEnabled:false });
  expect((await f.library.getMarkers(r.id)).intro).toBeNull(); expect(calls).toBe(0);
  const restored = new LocalLibrary(f.io); await restored.restore();
  expect(restored.metadataSettings.language).toBe("hi-IN"); expect(restored.metadataSettings.markersEnabled).toBe(false);
  await restored.updateMetadataSettings({markersEnabled:true});
  expect((await restored.getMarkers(r.id)).intro?.end).toBe(40); expect(calls).toBe(1);
  await restored.getMarkers(r.id); expect(calls).toBe(1);
  const again = new LocalLibrary(f.io); await again.restore();
  expect((await again.getMarkers(r.id)).intro?.end).toBe(40); expect(calls).toBe(1);
  expect(await again.refreshMarkers()).toEqual({checked:1,found:1}); expect(calls).toBe(2);
});

test("empty marker responses cache; temporary failures keep previous timings and retry", async () => {
  const f = fixture(); await f.library.addRoot(root);
  const r = f.library.state.records[0]!; r.tmdbId = 1;
  let calls = 0;
  f.io.markers = async () => { calls++; return {intro:null,recap:null,outro:null}; };
  await f.library.getMarkers(r.id); await f.library.getMarkers(r.id); expect(calls).toBe(1);
  r.skips = {intro:null,recap:{start:0,end:30},outro:{start:650,end:700}}; r.skipsAt = 0;
  f.io.markers = async () => { calls++; throw Error("offline"); };
  expect((await f.library.getMarkers(r.id)).recap?.end).toBe(30);
  expect((await f.library.getMarkers(r.id)).outro?.start).toBe(650); expect(calls).toBe(3);
});

test("playback marker requests share one lookup and discard results for a changed identity", async () => {
  const f = fixture(); await f.library.addRoot(root);
  const r = f.library.state.records[0]!; r.tmdbId = 1;
  let resolve!: (value: SkipSegments) => void; let calls = 0;
  f.io.markers = () => {calls++; return new Promise(done => {resolve = done;});};
  const a = f.library.getMarkers(r.id), b = f.library.getMarkers(r.id);
  expect(calls).toBe(1);
  await f.library.identify(r.id,{kind:"movies",title:"Another",tmdbId:2});
  resolve({intro:{start:0,end:30},recap:null,outro:null});
  expect((await a).intro).toBeNull(); expect((await b).intro).toBeNull(); expect(r.skips).toBeUndefined();
});

test("local playback API fetches missing markers without requiring a scan", async () => {
  const f = fixture(); await f.library.addRoot(root);
  const r = f.library.state.records[0]!; r.tmdbId = 1;
  f.io.markers = async () => ({intro:{start:5,end:35},recap:null,outro:null});
  const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
  expect((await api.skips(r.id)).intro?.end).toBe(35);
});

test("catalog discovery groups cast and collections, filters attention and unwatched movies", async () => {
  const f = fixture();
  f.files([file("Movie.A.2020.mp4"), file("Movie.B.2021.mp4")]);
  await f.library.addRoot(root);
  const [a, b] = f.library.state.records;
  for (const record of [a!, b!]) {
    record.cast = [{ id: 1, name: "Shared actor", character: "Lead", photo: null }];
    record.collection = { id: 9, name: "Movie collection" };
    record.card.matchStatus = "matched";
  }
  a!.card.poster = "file:///poster.jpg";
  b!.metadataError = "Artwork unavailable";
  const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
  expect(api.titlesByPerson().get("Shared actor")?.map((card) => card.id)).toEqual([a!.id, b!.id]);
  expect(api.collections()).toEqual([{ id: 9, name: "Movie collection", count: 2, poster: "file:///poster.jpg" }]);
  expect(api.collectionItems(9).map((card) => card.id)).toEqual([a!.id, b!.id]);
  expect(api.report("review").map((card) => card.id)).toEqual([b!.id]);
  expect(api.libraryStatus()).toEqual({ fileCount: 2, reviewCount: 1, markerCount: 0 });
  await api.watched(a!.id, true);
  expect((await api.items("movie", 0, "year", undefined, true)).items.map((card) => card.id)).toEqual([b!.id]);
  const controller = new AbortController();
  controller.abort();
  await expect(api.items("movie", 0, "name", controller.signal)).rejects.toThrow("cancelled");
  await api.removeTitle(b!.id);
  expect(api.collectionItems(9).map((card) => card.id)).toEqual([a!.id]);
});

test("catalog subtitle reads only a file's own tracks and respects cancellation", async () => {
  const f = fixture();
  await f.library.addRoot(root);
  const id = f.library.cards()[0]!.id;
  const uri = "content://videos/subtitle%with space.srt";
  let reads = 0;
  const api = new LocalApi(f.library, async (path) => { reads++; return path; }, async () => [{ track: uri, kind: "sidecar", title: "English", language: "en" }], async () => []);
  expect(await api.subtitle(id, uri)).toBe(uri);
  await expect(api.subtitle(id, "content://other.srt")).rejects.toThrow("Subtitle not found");
  const controller = new AbortController();
  controller.abort();
  await expect(api.subtitle(id, uri, controller.signal)).rejects.toThrow("cancelled");
  expect(reads).toBe(1);
});

test("selected-folder scans preserve other folders and report discoveries", async () => {
  const f = fixture();
  const second = { ...root, uri: "content://other", name: "Other movies" };
  f.library.state.roots = [root, second];
  const walks: string[] = [];
  f.io.walk = async folder => {
    walks.push(folder.uri);
    return [{ ...file(folder.uri === root.uri ? "Arrival.2016.mp4" : "Dune.2021.mp4"), uri: `${folder.uri}/video.mp4` }];
  };
  await f.library.scan();
  expect(f.library.state.records).toHaveLength(2);
  const otherId = f.library.state.records.find(r => r.root === second.uri)!.id;
  walks.length = 0;
  f.io.walk = async folder => { walks.push(folder.uri); return []; };
  await f.library.scan([root.uri]);
  expect(walks).toEqual([root.uri]);
  expect(f.library.state.records.map(r => r.id)).toEqual([otherId]);
  expect(f.library.scanProgress).toMatchObject({ phase: "Finished", folders: 1, found: 0, added: 0 });
  await f.library.scan([]);
  expect(f.library.state.records.map(r => r.id)).toEqual([otherId]);
});

test("All library view combines movies and television with shared pagination", async () => {
  const f = fixture();
  f.library.state.roots = [root];
  f.files([file("Arrival.2016.mp4"), file("Show.S01E01.mkv")]);
  await f.library.scan();
  const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
  const all = (await api.items("all", 0, "name")).items;
  expect(all.map(c => c.name)).toEqual(["Arrival", "Show"]);
  expect((await api.items("movie")).items.map(c => c.name)).toEqual(["Arrival"]);
  expect((await api.items("series")).items.map(c => c.name)).toEqual(["Show"]);
  expect((await api.items("all", 1, "name")).items.map(c => c.name)).toEqual(["Show"]);
  const home = await api.home();
  expect(home.rows.some(row => row.key === "titles")).toBe(true);
  expect(home.rows.some(row => row.key === "anime")).toBe(false);
});


test("series menu actions clear pending playback, mark every episode finished and delete the actual files", async () => {
  const f = fixture();
  f.files([file("Show.S01E01.mkv"), file("Show.S01E02.mkv")]);
  await f.library.addRoot({ ...root, kind: "tv" });
  const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
  const series = f.library.cards()[0]!;
  const episodes = api.episodes(series.id);
  const queue = new ProgressQueue({ load: async () => [], save: async () => {} });
  for (const episode of episodes) await queue.record({ itemId: episode.id, position: 120, duration: 1200, played: false, updatedAt: 1 });
  await applyTitleAction(api, queue, series.id, "remove");
  await queue.flush(api);
  expect((await api.home()).rows.some(row => row.key === "continue")).toBe(false);
  for (const episode of episodes) {
    expect(queue.latest(episode.id)).toBeUndefined();
    expect(f.library.record(episode.id).card.watch).toBeNull();
  }
  await applyTitleAction(api, queue, series.id, "finished");
  expect(f.library.cards()[0]!.watch?.played).toBe(true);
  expect(episodes.every(episode => f.library.record(episode.id).card.watch?.played)).toBe(true);
  await applyTitleAction(api, queue, series.id, "remove");
  await queue.flush(api);
  const restored = new LocalLibrary(f.io);
  await restored.restore();
  expect(restored.detail(series.id).item.watch?.played).toBeFalsy();
  expect(restored.detail(series.id).episodes?.every((episode) => episode.watch === null)).toBe(true);
  const deleted: string[] = [];
  f.io.deleteFile = async uri => { deleted.push(uri); };
  const expectedFiles = episodes.map(episode => f.library.record(episode.id).file.uri);
  await applyTitleAction(api, queue, series.id, "delete");
  expect(deleted.sort()).toEqual(expectedFiles.sort());
  expect(f.library.state.records).toHaveLength(0);
  expect((await api.home()).rows).toHaveLength(0);
});

test("episode actions finish, delete one, and delete a selected set without touching siblings", async () => {
  const f = fixture();
  f.files([
    file("Show.S01E01.mkv"),
    file("Show.S01E02.mkv"),
    file("Show.S01E03.mkv"),
  ]);
  await f.library.addRoot({ ...root, kind: "tv" });
  const api = new LocalApi(f.library, async () => "", async () => [], async () => []);
  const series = f.library.cards()[0]!;
  const episodes = api.episodes(series.id);
  expect(episodes).toHaveLength(3);
  const queue = new ProgressQueue({ load: async () => [], save: async () => {} });
  const [first, second, third] = episodes;
  await applyEpisodeAction(api, queue, first!.id, "finished");
  expect(f.library.record(first!.id).card.watch?.played).toBe(true);
  expect(f.library.record(second!.id).card.watch).toBeNull();
  expect(f.library.record(third!.id).card.watch).toBeNull();

  const deleted: string[] = [];
  f.io.deleteFile = async uri => { deleted.push(uri); };
  const firstUri = f.library.record(first!.id).file.uri;
  const secondUri = f.library.record(second!.id).file.uri;
  const thirdUri = f.library.record(third!.id).file.uri;
  await applyEpisodeAction(api, queue, [second!.id], "delete");
  expect(deleted).toEqual([secondUri]);
  expect(f.library.state.records.map(record => record.id)).not.toContain(second!.id);
  expect(f.library.state.records.map(record => record.id)).toContain(third!.id);

  await applyEpisodeAction(api, queue, [first!.id, third!.id], "delete");
  expect(deleted.sort()).toEqual([firstUri, secondUri, thirdUri].sort());
  expect(f.library.state.records).toHaveLength(0);
});

describe("auto folder detection", () => {
  test("keeps a numbered movie title out of the episode parser", () => {
    const parsed = parseLocalName("The 100/The.100.2014.mkv", "auto");
    expect(parsed.title).toBe("The 100");
    expect(parsed.season).toBeNull();
    expect(parsed.episode).toBeNull();
  });
  test("reads a season folder and episode marker as a series", () => {
    const parsed = parseLocalName(
      "Breaking Bad/Season 01/Breaking.Bad.S01E03.mkv",
      "auto",
    );
    expect(parsed.title).toBe("Breaking Bad");
    expect(parsed.season).toBe(1);
    expect(parsed.episode).toBe(3);
  });
  test("reads absolute episode numbers under a series folder", () => {
    const parsed = parseLocalName("Cyberpunk Edgerunners/01.mkv", "auto");
    expect(parsed.title).toBe("Cyberpunk Edgerunners");
    expect(parsed.season).toBe(1);
    expect(parsed.episode).toBe(1);
  });
  test("an auto root indexes movies and series side by side", async () => {
    const f = fixture();
    f.files([
      file("Arrival.2016.mp4"),
      file("Show/Season 1/Show.S01E01.mkv"),
    ]);
    await f.library.addRoot({ ...root, kind: "auto" });
    expect(f.library.cards().map(card => card.name).sort()).toEqual([
      "Arrival",
      "Show",
    ]);
  });
});

test("reconnects a moved folder and then a missing file without changing watch identity", async () => {
  const fixtureData = fixture();
  const { library } = fixtureData;
  await library.addRoot({ ...root });
  const id = library.state.records[0]!.id;
  await library.progress(id, 90, 600);

  const replacement = { uri: "content://replacement", name: "Moved movies" };
  fixtureData.files([{ ...file("Other.mp4"), uri: "content://replacement/Other.mp4" }]);
  await expect(library.reconnectRoot(root.uri, replacement)).rejects.toThrow("No existing videos match");
  expect(library.record(id).root).toBe(root.uri);

  const moved = { ...file(), uri: `${replacement.uri}/Arrival.2016.mp4` };
  fixtureData.files([moved]);
  await library.reconnectRoot(root.uri, replacement);
  expect(library.record(id).file.uri).toBe(moved.uri);

  fixtureData.files([]);
  await library.scan();
  expect(library.state.records).toHaveLength(0);
  expect(library.state.missingFiles?.[0]?.id).toBe(id);
  const restored = new LocalLibrary(fixtureData.io);
  await restored.restore();
  const picked = { ...file(), uri: "content://another/Arrival.2016.mp4" };
  fixtureData.files([picked]);
  await restored.reconnectFile(id, picked.uri, picked.name);
  expect(restored.record(id).file.uri).toBe(picked.uri);
  expect(restored.record(id).card.watch?.position).toBe(90);
  expect(restored.state.missingFiles).toHaveLength(0);
});

test("genre and runtime filters match across the complete catalog before pagination", async () => {
  const f = fixture();
  f.files([
    file("First Match.mp4"),
    ...Array.from({ length: 62 }, (_, i) => file(`Other Movie ${i + 1900}.mp4`)),
  ]);
  await f.library.addRoot({ ...root });
  for (const record of f.library.state.records) {
    record.card.genres = ["Comedy"];
    record.card.runtime = record.id === 1 ? 87 : 110;
  }
  const api = new LocalApi(f.library, async () => "", async () => []);
  const plain = await api.items("all", 0, "added");
  expect(plain.items.some((card) => card.id === 1)).toBe(false);
  const filtered = await api.items("all", 0, "added", undefined, false, { genre: "Comedy", maxRuntime: 90 });
  expect(filtered.items.map((card) => card.id)).toEqual([1]);
  const otherGenre = await api.items("all", 0, "added", undefined, false, { genre: "Drama" });
  expect(otherGenre.items).toHaveLength(0);
});

test("storage cleanup reports only files Android deleted and retains failures for retry", async () => {
  const f = fixture();
  const removable = file("Old Video.mp4", 90);
  const locked = file("Read Only.mp4", 200);
  f.files([removable, locked]);
  f.io.deleteFile = async (uri) => {
    if (uri === locked.uri) throw new Error("Read only");
  };
  await f.library.addRoot({ ...root });
  const ids = f.library.state.records.map((record) => record.id);
  expect(await f.library.deleteFiles(ids)).toEqual({ deleted: 1, failed: 1, bytes: 90 });
  expect(f.library.state.records.map((record) => record.file.uri)).toEqual([locked.uri]);
  expect(f.library.state.excluded).toEqual([removable.uri]);
});

test("marking and unmarking a season updates every selected episode in one library notification", async () => {
  const f = fixture();
  f.files([file("Show/Season 01/Show.S01E01.mkv"), file("Show/Season 01/Show.S01E02.mkv"),
    file("Show/Season 02/Show.S02E01.mkv")]);
  await f.library.addRoot({ ...root, kind: "tv" });
  const ids = f.library.state.records.filter((r) => r.card.seasonNumber === 1).map((r) => r.id);
  const snapshots: boolean[][] = [];
  const unsubscribe = f.library.subscribe(() => snapshots.push(ids.map((id) => Boolean(f.library.record(id).card.watch?.played))));
  await f.library.setEpisodesWatched(ids, true);
  await f.library.setEpisodesWatched(ids, false);
  unsubscribe();
  expect(snapshots).toEqual([[true, true], [false, false]]);
  expect(f.library.state.records.find((r) => r.card.seasonNumber === 2)?.card.watch).toBeNull();
});
