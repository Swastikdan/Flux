import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildApp } from "@/app";
import { runMigrations, run } from "@/db";
import { initConfig, APP_VERSION, save } from "@/config";
import { createUser } from "@/accounts";
import { createDevice } from "@/auth";

describe("Elysia API Routes (PRD 9)", () => {
  let app: ReturnType<typeof buildApp>;
  let testUserId: number;

  beforeAll(async () => {
    await runMigrations();
    await initConfig();
    run("INSERT OR IGNORE INTO libraries (id, name, type, language) VALUES (1, 'Test Lib', 'movies', 'en-US')");
    run("INSERT OR IGNORE INTO items (id, library_id, kind, name, sort_title) VALUES (1, 1, 'movie', 'Test Movie', 'test movie')");
    const user = await createUser("routes-admin", "routes-test-password-long", "admin");
    testUserId = user.id;
    const { token } = createDevice("Routes admin", null, null, user.id);
    app = buildApp();
    const handle = app.handle.bind(app);
    app.handle = (request: Request) => {
      if (new URL(request.url).pathname !== "/api/server/status") {
        const headers = new Headers(request.headers); headers.set("authorization", `Bearer ${token}`);
        request = new Request(request, { headers });
      }
      return handle(request);
    };
  });

  test("public status probe omits operational details; paired status includes them", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/server/status"));
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.version).toBe(APP_VERSION);
    expect(typeof data.serverId).toBe("string");
    expect(typeof data.setupComplete).toBe("boolean");
    expect(data).not.toHaveProperty("recentScans");

    const { token } = createDevice("Status test device", null, null, testUserId);
    const paired = await app.handle(new Request("http://localhost:8765/api/server/status", {
      headers: { Authorization: `Bearer ${token}` },
    }));
    const privateStatus = await paired.json();
    expect(typeof privateStatus.adminAvailable).toBe("boolean");
    expect(privateStatus.serverId).toBe(data.serverId);
    expect(Array.isArray(privateStatus.recentScans)).toBe(true);
  });

  test("certificate download is public and only present after LAN setup", async () => {
    const res = await app.handle(
      new Request("http://localhost:8765/api/server/certificate"),
    );
    expect([200, 404]).toContain(res.status);
    if (res.status === 200) {
      expect(res.headers.get("content-type")).toContain("pem");
      expect(await res.text()).toContain("BEGIN CERTIFICATE");
    }
  });

  test("playback diagnostics retain bounded metadata without media paths", async () => {
    const reported = await app.handle(new Request("http://localhost:8765/api/diagnostics/playback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "rebuffer", path: "hls", durationMs: 850 }),
    }));
    expect(reported.status).toBe(200);

    const response = await app.handle(new Request("http://localhost:8765/api/diagnostics/playback"));
    const { events } = await response.json();
    expect(events[0]).toMatchObject({ kind: "rebuffer", path: "hls", durationMs: 850 });
    expect(events[0]).not.toHaveProperty("filePath");
  });

  test("GET /api/items honours the requested limit", async () => {
    run("INSERT OR IGNORE INTO items (id, library_id, kind, name, sort_title) VALUES (30, 1, 'movie', 'Limit A', 'limit a'), (31, 1, 'movie', 'Limit B', 'limit b')");
    try {
      const all = await (await app.handle(new Request("http://localhost:8765/api/items"))).json();
      expect(all.items.length).toBeGreaterThanOrEqual(2);

      const res = await app.handle(new Request("http://localhost:8765/api/items?limit=1"));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.items).toHaveLength(1);
    } finally {
      run("DELETE FROM items WHERE id IN (30, 31)");
    }
  });

  test("downloads validate resumed bytes against the current source representation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flux-download-test-"));
    const path = join(dir, "source.mp4");
    await Bun.write(path, "0123456789");
    const info = await stat(path);
    run("INSERT INTO media_files (id, library_id, item_id, path, folder_key, size, mtime, container, video_codec) VALUES (700, 1, 1, ?, 'download-test', 10, ?, 'mp4', 'h264')", path, Math.floor(info.mtimeMs));
    try {
      const infoResponse = await app.handle(new Request("http://localhost:8765/api/download/700/info"));
      expect(infoResponse.status).toBe(200);
      const metadata = await infoResponse.json();
      const etag = metadata.etag;
      expect(etag).toBeTruthy();
      expect(metadata.size).toBe(10);
      expect(metadata).not.toHaveProperty("path");
      const resumed = await app.handle(new Request("http://localhost:8765/api/download/700", { headers: { Range: "bytes=4-", "If-Range": etag! } }));
      expect(resumed.status).toBe(206);
      expect(await resumed.text()).toBe("456789");
      expect(resumed.headers.get("content-range")).toBe("bytes 4-9/10");
      const changed = await app.handle(new Request("http://localhost:8765/api/download/700", { headers: { Range: "bytes=4-", "If-Range": '"old-representation"' } }));
      expect(changed.status).toBe(200);
      expect(await changed.text()).toBe("0123456789");
      expect(changed.headers.get("etag")).toBe(etag);
    } finally { run("DELETE FROM media_files WHERE id=700"); await rm(dir, { recursive: true, force: true }); }
  });

  test("direct streaming never sends an unprepared MKV as MP4", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flux-stream-test-"));
    const source = join(dir, "source.mkv");
    const prepared = join(dir, "prepared.mp4");
    await Bun.write(source, "original-mkv");
    await Bun.write(prepared, "prepared-mp4");
    run(`INSERT INTO media_files (id, library_id, item_id, path, folder_key, size, mtime,
      container, video_codec, audio_json, analysis_status, optimized_status)
      VALUES (702,1,1,?,'stream-test',12,1,'matroska','hevc',?,'probed','failed')`,
      source, JSON.stringify([{ codec: "eac3", channels: 6 }]));
    try {
      const blocked = await app.handle(new Request("http://localhost/api/stream/702"));
      expect(blocked.status).toBe(409);
      expect((await blocked.json()).error).toContain("finish preparation");
      run("UPDATE media_files SET optimized_path = ?, optimized_mtime = 1 WHERE id = 702", prepared);
      const ready = await app.handle(new Request("http://localhost/api/stream/702", { headers: { Range: "bytes=0-7" } }));
      expect(ready.status).toBe(206);
      expect(ready.headers.get("content-type")).toBe("video/mp4");
      expect(await ready.text()).toBe("prepared");
      // Codec support is decided by the manifest's browser capabilities;
      // the stream guard must still allow an original HEVC MP4.
      run("UPDATE media_files SET optimized_path = NULL, container = 'mp4' WHERE id = 702");
      const native = await app.handle(new Request("http://localhost/api/stream/702"));
      expect(native.status).toBe(200);
      expect(await native.text()).toBe("original-mkv");
    } finally {
      run("DELETE FROM media_files WHERE id=702");
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("audio selections use source track indices, independent of the preferred language", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flux-audio-test-"));
    const source = join(dir, "source.mp4");
    const prepared = join(dir, "prepared.mp4");
    await Bun.write(source, "all-audio-tracks");
    await Bun.write(prepared, "first-track-only");
    run(`INSERT INTO media_files (id, library_id, item_id, path, folder_key, size, mtime,
      container, video_codec, audio_json, optimized_path, optimized_mtime)
      VALUES (701,1,1,?,'audio-test',15,1,'mp4','h264',?,?,1)`, source,
      JSON.stringify([{ codec: "aac", language: "hin", channels: 2, isDefault: true },
        { codec: "aac", language: "eng", channels: 2 }]), prepared);
    try {
      for (const language of ["en", "hi"]) {
        await save({ preferredAudioLanguage: language });
        const preferred = await (await app.handle(new Request("http://localhost:8765/api/play/701"))).json();
        expect(preferred.selectedAudioIndex).toBe(0);
        expect(preferred.path).toBe("direct");
        // Repeated transitions must select the actual requested track, including index zero.
        for (const audio of [1, 0, 1, 0]) {
          const response = await app.handle(new Request(`http://localhost:8765/api/play/701?audio=${audio}`));
          expect(response.status).toBe(200);
          const manifest = await response.json();
          expect(manifest.selectedAudioIndex).toBe(audio);
          expect(manifest.path).toBe(audio === 0 ? "direct" : "unsupported");
        }
      }
      const metadata = await (await app.handle(new Request("http://localhost:8765/api/download/701/info"))).json();
      expect(metadata.source).toBe("original");
      const download = await app.handle(new Request("http://localhost:8765/api/download/701"));
      expect(download.headers.get("X-Flux-Source")).toBe("original");
      expect(await download.text()).toBe("all-audio-tracks");
      run("UPDATE media_files SET optimized_path = NULL WHERE id = 701");
      const original = await (await app.handle(new Request("http://localhost:8765/api/play/701?audio=0"))).json();
      expect(original.path).toBe("direct");
    } finally {
      await save({ preferredAudioLanguage: "en" });
      run("DELETE FROM media_files WHERE id=701");
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("live conversion endpoints reject requests without launching FFmpeg", async () => {
    for (const mode of ["remux", "transcode"]) {
      const response = await app.handle(new Request(`http://localhost:8765/api/stream/1/${mode}`));
      expect(response.status).toBe(409);
      expect((await response.json()).error).toContain("Live conversion is disabled");
    }
  });

  test("POST /api/progress saves watch progress", async () => {
    const res = await app.handle(
      new Request("http://localhost:8765/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: 1,
          position: 120,
          duration: 3600,
          played: false,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
  });

  test("GET /api/search finds a matched title and keeps episodes in their own list", async () => {
    run("INSERT OR IGNORE INTO items (id, library_id, kind, name, sort_title, match_status) VALUES (40, 1, 'movie', 'Zebra Searchable', 'zebra searchable', 'matched')");
    try {
      const res = await app.handle(
        new Request("http://localhost:8765/api/search?q=Zebra"),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.titles.map((item: any) => item.id)).toContain(40);
      expect(data.titles.map((item: any) => item.id)).not.toContain(12);
      expect(data.episodes.length).toBe(0);
    } finally {
      run("DELETE FROM items WHERE id = 40");
    }
  });

  test("GET /api/items/:id returns series with seasons and episodes", async () => {
    run("INSERT OR IGNORE INTO items (id, library_id, kind, name, sort_title, match_status) VALUES (10, 1, 'series', 'Test Series', 'test series', 'matched')");
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number) VALUES (11, 1, 10, 'season', 'Season 1', 'season 1', 1)");
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status) VALUES (12, 1, 10, 'episode', 'S01E01 · Pilot', 'pilot', 1, 1, 'matched')");
    run("INSERT OR IGNORE INTO item_metadata (item_id, overview, runtime, rating) VALUES (12, 'Great pilot episode', 45, 8.5)");
    run("INSERT OR IGNORE INTO media_files (id, library_id, item_id, path, folder_key, size, mtime, container, video_codec) VALUES (100, 1, 12, '/test/s01e01.mp4', 'test', 1000, 1000, 'mp4', 'h264')");

    const res = await app.handle(new Request("http://localhost:8765/api/items/10"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.item.kind).toBe("series");
    expect(Array.isArray(data.seasons)).toBe(true);
    expect(data.seasons.length).toBe(1);
    expect(data.seasons[0].number).toBe(1);
    expect(Array.isArray(data.episodes)).toBe(true);
    expect(data.episodes.length).toBe(1);
    expect(data.episodes[0].seasonNumber).toBe(1);
    expect(data.episodes[0].episodeNumber).toBe(1);
    expect(data.episodes[0].fileId).toBe(100);
    expect(data.episodes[0].overview).toBe("Great pilot episode");
    expect(data.episodes[0].runtime).toBe(45);
  });

  test("GET /api/matches/review excludes episodes from review queue", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/matches/review"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.items)).toBe(true);
    // Ensure no items in the review queue have kind = 'episode'
    const episodeEntries = data.items.filter((i: any) => i.kind === "episode");
    expect(episodeEntries.length).toBe(0);
  });

  test("GET /api/logs returns a lines array", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/logs"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.lines)).toBe(true);
  });

  test("GET /api/matches/review?status=all exposes matched titles for manual remapping", async () => {
    run("INSERT OR IGNORE INTO items (id, library_id, kind, folder_key, name, sort_title, match_status, tmdb_type, tmdb_id, matched_by, score) VALUES (20, 1, 'movie', 'Inception (2010)', 'Wrongly Matched Film', 'wrongly matched film', 'matched', 'movie', 999, 'search', 0.61)");
    run("UPDATE items SET folder_key = 'Inception (2010)' WHERE id = 20");
    run("INSERT OR IGNORE INTO media_files (id, library_id, item_id, path, folder_key, size, mtime) VALUES (200, 1, 20, '/tmp/Movies/Inception (2010)/Inception.2010.1080p.mkv', 'Inception (2010)', 1, 1)");
    run("UPDATE media_files SET item_id = 20, unavailable = 0 WHERE id = 200");

    const attention = await app.handle(new Request("http://localhost:8765/api/matches/review"));
    const attentionData = await attention.json();
    expect(attentionData.items.some((i: any) => i.id === 20)).toBe(false);
    expect(typeof attentionData.counts.all).toBe("number");
    expect(attentionData.counts.attention).toBe(attentionData.counts.review + attentionData.counts.unmatched);

    const all = await app.handle(new Request("http://localhost:8765/api/matches/review?status=all"));
    const allData = await all.json();
    const entry = allData.items.find((i: any) => i.id === 20);
    expect(entry).toBeTruthy();
    expect(entry.matchStatus).toBe("matched");
    expect(entry.matchedBy).toBe("search");
    expect(entry.tmdbId).toBe(999);
    expect(entry.originalName).toBe("Inception (2010)");
    expect(entry.fileName).toBe("Inception.2010.1080p.mkv");

    const searched = await app.handle(new Request("http://localhost:8765/api/matches/review?status=all&q=Wrongly"));
    const searchedData = await searched.json();
    expect(searchedData.items.some((i: any) => i.id === 20)).toBe(true);
    expect(searchedData.items.every((i: any) => /wrongly/i.test(i.name) || /wrongly/i.test(i.sort_title ?? ""))).toBe(true);

    // A wrong match replaces the title, so searching by the on-disk folder name
    // must still find the item through its file path.
    const byFolder = await app.handle(new Request("http://localhost:8765/api/matches/review?status=all&q=Inception"));
    const byFolderData = await byFolder.json();
    expect(byFolderData.items.some((i: any) => i.id === 20)).toBe(true);
  });

  test("nextUpEpisodes and GET /api/home handles played episodes without crashing", async () => {
    // Mark episode 12 as played
    run("INSERT OR REPLACE INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played) VALUES (?, 12, 2700, 2700, 1)", testUserId);
    const res = await app.handle(new Request("http://localhost:8765/api/home"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty("rows");
  });

  test("Next up never repeats the in-progress episode from Continue watching", async () => {
    // Use a dedicated series so this test never changes the series fixture above.
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number) VALUES (910, 1, NULL, 'season', 'Nested Season 1', 'nested season 1', 1)");
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status) VALUES (911, 1, 910, 'episode', 'S01E01 · First', 'nested first', 1, 1, 'matched')");
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status) VALUES (912, 1, 910, 'episode', 'S01E02 · Second', 'nested second', 1, 2, 'matched')");
    run("INSERT OR IGNORE INTO items (id, library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status) VALUES (913, 1, 910, 'episode', 'S01E03 · Third', 'nested third', 1, 3, 'matched')");

    const rowsOf = (data: any, key: string) =>
      (data.rows.find((r: any) => r.key === key)?.items ?? []).map((i: any) => i.id);

    try {
      // Episode 911 is finished; episode 912 is mid-playback.
      run("INSERT OR REPLACE INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played) VALUES (?, 911, 2700, 2700, 1)", testUserId);
      run("INSERT OR REPLACE INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played) VALUES (?, 912, 600, 2700, 0)", testUserId);

      const inProgress = await (await app.handle(new Request("http://localhost:8765/api/home"))).json();
      expect(rowsOf(inProgress, "continue")).toContain(912);
      expect(rowsOf(inProgress, "next")).not.toContain(912);
      expect(rowsOf(inProgress, "next")).not.toContain(913);

      // Once episode 912 is finished, episode 913 becomes Next up.
      await app.handle(
        new Request("http://localhost:8765/api/watch/912/played", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ played: true }),
        }),
      );
      const finished = await (await app.handle(new Request("http://localhost:8765/api/home"))).json();
      expect(rowsOf(finished, "next")).toContain(913);
      expect(rowsOf(finished, "next")).not.toContain(912);
      expect(rowsOf(finished, "continue")).not.toContain(912);
    } finally {
      run("DELETE FROM watch_state WHERE item_id IN (911, 912, 913)");
      run("DELETE FROM items WHERE id IN (913, 912, 911, 910)");
    }
  });

  test("POST /api/items/:id/match strictly rejects cross-type matching and episode matching", async () => {
    // 1. Movie matching as tv should be rejected with 400
    const resMovieAsTv = await app.handle(
      new Request("http://localhost:8765/api/items/1/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tmdbId: 100, type: "tv" }),
      }),
    );
    expect(resMovieAsTv.status).toBe(400);

    // 2. Series matching as movie should be rejected with 400
    const resSeriesAsMovie = await app.handle(
      new Request("http://localhost:8765/api/items/10/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tmdbId: 100, type: "movie" }),
      }),
    );
    expect(resSeriesAsMovie.status).toBe(400);

    // 3. Episode matching should be rejected with 400
    const resEpisode = await app.handle(
      new Request("http://localhost:8765/api/items/12/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tmdbId: 100, type: "tv" }),
      }),
    );
    expect(resEpisode.status).toBe(400);
  });

  test("GET /api/admin/artwork/storage returns storage metrics", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/admin/artwork/storage"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty("originalsCount");
    expect(data).toHaveProperty("derivedCount");
    expect(data).toHaveProperty("totalBytes");
  });

  test("POST /api/admin/artwork/cache-all triggers background caching", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/admin/artwork/cache-all", { method: "POST" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.status).toBe("started");
  });

  test("GET /api/people/:id/photo serves avatar fallback when offline/uncached", async () => {
    run("INSERT OR IGNORE INTO people (id, tmdb_id, name, profile_path) VALUES (99, 1234, 'Actor Name', '/sample_photo.jpg')");
    const res = await app.handle(new Request("http://localhost:8765/api/people/99/photo"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    const text = await res.text();
    expect(text).toContain("<svg");
    expect(text).toContain(">A<");
  });

  test("GET /api/images/:id serves placeholder SVG fallback instead of 302 redirect when offline", async () => {
    run("INSERT OR IGNORE INTO artwork (id, item_id, kind, source, url) VALUES (999, 1, 'poster', 'tmdb', 'https://image.tmdb.org/t/p/w780/nonexistent.jpg')");
    const res = await app.handle(new Request("http://localhost:8765/api/images/999"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    const text = await res.text();
    expect(text).toContain("<svg");
  });

  test("GET /api/images/:id serves the cached original at full resolution", async () => {
    const dir = await mkdtemp(join(tmpdir(), "flux-artwork-original-"));
    const originalPath = join(dir, "original.png");
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await Bun.write(originalPath, bytes);
    const remote = "https://image.tmdb.org/t/p/w780/route-original-test.png";
    const { getArtworkStorageStats } = await import("@/artwork");
    await getArtworkStorageStats();
    run("INSERT OR REPLACE INTO local_artwork (url, hash, original_path, width, height, format, size_bytes) VALUES (?,?,?,?,?,?,?)",
      remote, "route-original-hash", originalPath, 1, 1, "png", bytes.byteLength);
    run("INSERT OR REPLACE INTO artwork (id, item_id, kind, source, url) VALUES (980, 1, 'poster', 'tmdb', ?)", remote);
    try {
      for (const query of ["?w=original", ""]) {
        const res = await app.handle(new Request(`http://localhost:8765/api/images/980${query}`));
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("image/png");
        expect((await res.arrayBuffer()).byteLength).toBe(bytes.byteLength);
      }
    } finally {
      run("DELETE FROM artwork WHERE id = 980");
      run("DELETE FROM local_artwork WHERE url = ?", remote);
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/images/:id serves a fast derivative for local sidecar artwork", async () => {
    const source = join(import.meta.dir, "../../../apps/web/public/icons/pwa-192.png");
    run("INSERT OR REPLACE INTO artwork (id, item_id, kind, source, url) VALUES (982, 1, 'poster', 'local', ?)", source);
    try {
      const preview = await app.handle(new Request("http://localhost:8765/api/images/982?w=64&preview=1"));
      expect(preview.status).toBe(200);
      expect(preview.headers.get("content-type")).toContain("image/webp");
      expect((await preview.arrayBuffer()).byteLength).toBeGreaterThan(0);

      const original = await app.handle(new Request("http://localhost:8765/api/images/982?w=original"));
      expect(original.status).toBe(200);
      expect(original.headers.get("content-type")).toContain("image/png");
    } finally {
      run("DELETE FROM artwork WHERE id = 982");
    }
  });

  test("catalog cards leave artwork sizing to the client", async () => {
    run("INSERT OR IGNORE INTO items (id, library_id, kind, name, sort_title) VALUES (32, 1, 'movie', 'Artwork Size Test', 'artwork size test')");
    run("INSERT OR REPLACE INTO artwork (id, item_id, kind, source, url) VALUES (981, 32, 'poster', 'tmdb', 'https://image.tmdb.org/t/p/w780/route-size-test.jpg')");
    try {
      const res = await app.handle(new Request("http://localhost:8765/api/items?limit=2000"));
      const data = await res.json();
      const item = data.items.find((entry: { id: number }) => entry.id === 32);
      expect(item.poster).toBe("/api/images/981");
    } finally {
      run("DELETE FROM artwork WHERE id = 981");
      run("DELETE FROM items WHERE id = 32");
    }
  });

  test("PUT /api/settings persists offline-cache preferences and rejects out-of-range values", async () => {
    try {
      const res = await app.handle(
        new Request("http://localhost:8765/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prefetchMaxConcurrent: 4,
            prefetchMaxCacheMb: 120,
          }),
        }),
      );
      expect(res.status).toBe(200);
      const saved = await res.json();
      expect(saved.settings).toMatchObject({
        prefetchMaxConcurrent: 4,
        prefetchMaxCacheMb: 120,
      });

      // Round-trips through GET instead of only echoing the request.
      const read = await (await app.handle(new Request("http://localhost:8765/api/settings"))).json();
      expect(read.settings.prefetchMaxConcurrent).toBe(4);
      expect(read.settings.prefetchMaxCacheMb).toBe(120);

      const invalid = await app.handle(
        new Request("http://localhost:8765/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prefetchMaxConcurrent: 50 }),
        }),
      );
      expect(invalid.status).toBe(422);
    } finally {
      await app.handle(
        new Request("http://localhost:8765/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prefetchMaxConcurrent: 3, prefetchMaxCacheMb: 50 }),
        }),
      );
    }
  });

  test("PUT /api/settings persists preparation storage and deletion policy", async () => {
    try {
      const res = await app.handle(
        new Request("http://localhost:8765/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            optimizeStorage: "media",
            replaceOriginal: true,
            moveOriginalsToTrash: false,
          }),
        }),
      );
      expect(res.status).toBe(200);
      const saved = await res.json();
      expect(saved.settings).toMatchObject({
        optimizeStorage: "media",
        replaceOriginal: true,
        moveOriginalsToTrash: false,
      });

      const read = await (await app.handle(new Request("http://localhost:8765/api/settings"))).json();
      expect(read.settings.optimizeStorage).toBe("media");
      expect(read.settings.replaceOriginal).toBe(true);
      expect(read.settings.moveOriginalsToTrash).toBe(false);
    } finally {
      await app.handle(
        new Request("http://localhost:8765/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            optimizeStorage: "data",
            replaceOriginal: false,
            moveOriginalsToTrash: true,
          }),
        }),
      );
    }
  });

  test("play manifest previews the next episode with series artwork as a fallback", async () => {
    run("INSERT OR REPLACE INTO items (id, library_id, kind, name, sort_title) VALUES (7100, 1, 'series', 'Next Show', 'next show')");
    run(
      `INSERT OR REPLACE INTO items
         (id, library_id, parent_id, kind, name, sort_title, season_number, episode_number)
       VALUES (7101, 1, 7100, 'episode', 'S01E01 · First', 'next show s01e01', 1, 1),
              (7102, 1, 7100, 'episode', 'S01E02 · Second', 'next show s01e02', 1, 2)`,
    );
    const insertFile = (id: number, itemId: number, path: string) =>
      run(
        `INSERT OR REPLACE INTO media_files
           (id, library_id, item_id, path, folder_key, size, mtime, container, video_codec,
            audio_json, analysis_status)
         VALUES (?, 1, ?, ?, 'next-show', 1, 1, 'mp4', 'h264', ?, 'probed')`,
        id, itemId, path, JSON.stringify([{ codec: "aac", channels: 2 }]),
      );
    insertFile(7103, 7101, "/tmp/flux-next-show-s01e01.mp4");
    insertFile(7104, 7102, "/tmp/flux-next-show-s01e02.mp4");
    try {
      // Episode stills are not guaranteed; the series poster keeps the card full.
      run("INSERT INTO artwork (item_id, kind, url) VALUES (7100, 'poster', 'https://example.test/series.jpg')");
      const fromSeries = await (await app.handle(
        new Request("http://localhost:8765/api/play/7103?native=1"),
      )).json();
      expect(fromSeries.next?.subtitle).toBe("S01E02 · Second");
      expect(fromSeries.next?.poster).toMatch(/^\/api\/images\/\d+\?w=300$/);

      // A real episode still wins over the series fallback.
      run("INSERT INTO artwork (item_id, kind, url) VALUES (7102, 'thumb', 'https://example.test/episode.jpg')");
      const fromEpisode = await (await app.handle(
        new Request("http://localhost:8765/api/play/7103?native=1"),
      )).json();
      expect(fromEpisode.next?.poster).toMatch(/^\/api\/images\/\d+\?w=300$/);
      expect(fromEpisode.next?.poster).not.toBe(fromSeries.next?.poster);
    } finally {
      run("DELETE FROM artwork WHERE item_id IN (7100, 7102)");
      run("DELETE FROM media_files WHERE id IN (7103, 7104)");
      run("DELETE FROM items WHERE id IN (7101, 7102, 7100)");
    }
  });

  test("GET /api/unknown-route returns 404", async () => {
    const res = await app.handle(new Request("http://localhost:8765/api/does-not-exist"));
    expect(res.status).toBe(404);
  });
});
