import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { downloadPath } from "@flux/api-client/contracts/connection";
import { Database } from "bun:sqlite";
import type { HomePayload, ItemCard, Playability, TitleDetail } from "@flux/api-client/types";

const ffmpeg = Bun.which("ffmpeg");
if (!ffmpeg) throw new Error("Install FFmpeg and put ffmpeg on PATH before running this check.");

async function waitFor<T>(description: string, probe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 20_000;
  do {
    const result = await probe();
    if (result !== undefined) return result;
    await Bun.sleep(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}.`);
}

const root = join(import.meta.dir, "..");
const scratch = await mkdtemp(join(tmpdir(), "flux-playback-"));
const media = join(scratch, "media");
const data = join(scratch, "data");
const fixture = join(media, "Flux Smoke Test (2020).mp4");
const conversionFixture = join(media, "Flux Conversion Test (2021).mkv");
const remuxFixture = join(media, "Flux Packet Test (2022).mkv");
const qualityFixture = join(media, "Flux Quality Test (2023).mp4");
const logPath = join(scratch, "server.log");

try {
  await mkdir(media);
  await mkdir(data);
  await writeFile(
    join(data, "config.json"),
    JSON.stringify({
      autoOptimize: true,
      optimizeStorage: "media",
      replaceOriginal: true,
      optimizeMaxCacheGb: 0,
      probeConcurrency: 2,
    }),
  );
  const generated = Bun.spawnSync(
    [
      ffmpeg,
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=24",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-movflags",
      "+faststart",
      fixture,
    ],
    { stderr: "inherit" },
  );
  assert.equal(
    generated.exitCode,
    0,
    "FFmpeg could not create the fixture. Check for libx264 support.",
  );
  const conversionSource = Bun.spawnSync(
    [
      ffmpeg,
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      fixture,
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:sample_rate=48000:duration=2",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-map",
      "2:a:0",
      "-c:v",
      "mpeg4",
      "-c:a:0",
      "aac",
      "-c:a:1",
      "ac3",
      conversionFixture,
    ],
    { stderr: "inherit" },
  );
  assert.equal(conversionSource.exitCode, 0, "FFmpeg could not create the conversion fixture.");
  const remuxSource = Bun.spawnSync(
    [
      ffmpeg,
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      fixture,
      "-c",
      "copy",
      remuxFixture,
    ],
    { stderr: "inherit" },
  );
  assert.equal(remuxSource.exitCode, 0, "FFmpeg could not create the remux fixture.");
  const qualitySource = Bun.spawnSync(
    [
      ffmpeg,
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=1280x720:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-threads",
      "1",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      qualityFixture,
    ],
    { stderr: "inherit" },
  );
  assert.equal(qualitySource.exitCode, 0, "FFmpeg could not create the quality fixture.");

  // Start with no Flux settings or credentials from the caller or any .env file.
  const output = await open(logPath, "w");
  try {
    // Built here unless FLUX_SERVER_BIN points at an existing binary.
    let serverBin = process.env.FLUX_SERVER_BIN;
    if (!serverBin) {
      const built = Bun.spawnSync(
        ["cargo", "build", "--release", "--manifest-path", join(root, "apps/server/Cargo.toml")],
        { stdout: "inherit", stderr: "inherit" },
      );
      assert.equal(built.exitCode, 0, "cargo build failed for apps/server.");
      serverBin = join(root, "apps/server/target/release/flux-server");
    }
    const server = Bun.spawn([serverBin, "--no-ui", "--dev-admin"], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        PORT: "0",
        FLUX_DATA_DIR: data,
        FLUX_LOG_DIR: join(scratch, "logs"),
        FLUX_FFMPEG: ffmpeg,
        FLUX_DEV: "1",
        FLUX_DEV_ADMIN: "1",
      },
      stdout: output.fd,
      stderr: output.fd,
      stdin: "ignore",
    });
    try {
      const port = await waitFor("the loopback server", async () => {
        assert.equal(server.exitCode, null, "The server exited during startup.");
        const outputText = await Bun.file(logPath).text();
        return outputText.match(/Flux v[^\s]+ → http:\/\/localhost:(\d+)/)?.[1];
      });
      const origin = `http://127.0.0.1:${port}`;
      let cookie: string | undefined;

      async function request(
        path: string,
        body?: object,
        headers = new Headers(),
        method = body ? "POST" : "GET",
      ) {
        if (cookie) headers.set("Cookie", cookie);
        if (body) headers.set("Content-Type", "application/json");
        const response = await fetch(`${origin}/api${path}`, {
          method,
          body: body ? JSON.stringify(body) : undefined,
          headers,
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok)
          throw new Error(`${path} returned HTTP ${response.status}: ${await response.text()}`);
        return response;
      }

      const initial = (await (await request("/auth/setup")).json()) as { ownerCreated: boolean };
      assert.equal(initial.ownerCreated, false, "The smoke server should start without an owner.");
      const devLogin = await fetch(`${origin}/api/auth/dev-login`, {
        signal: AbortSignal.timeout(5_000),
      });
      assert.equal(
        devLogin.status,
        404,
        "The production build must omit the development login route.",
      );
      await devLogin.body?.cancel();
      const owner = await request("/auth/setup/owner", {
        username: "smoke-owner",
        password: crypto.randomUUID(),
      });
      cookie = owner.headers.get("Set-Cookie")?.split(";", 1)[0];
      await owner.body?.cancel();
      assert.ok(cookie, "Owner setup should return a browser session cookie.");

      const library = (await (
        await request("/libraries", {
          name: "Smoke movies",
          type: "movies",
          paths: [media],
        })
      ).json()) as { id: number };
      const item = await waitFor("the fixture to appear in the scanned library", async () => {
        const catalog = (await (await request(`/items?libraryId=${library.id}`)).json()) as {
          items: ItemCard[];
        };
        return catalog.items.find(({ name }) => name === "Flux Smoke Test");
      });
      const setup = (await (await request("/auth/setup/complete", {})).json()) as {
        setupComplete: boolean;
      };
      assert.equal(setup.setupComplete, true);
      const home = (await (await request("/home")).json()) as HomePayload;
      assert.ok(
        home.rows.some(
          (row) => row.key === "recent-movies" && row.items.some((card) => card.id === item.id),
        ),
        "New movies should appear on Home before metadata matching.",
      );
      const detail = (await (await request(`/items/${item.id}`)).json()) as TitleDetail;
      assert.ok(detail.file, "The scanned movie should have a playable file.");
      const fileId = detail.file.fileId;
      const manifest = (await (await request(`/play/${fileId}`)).json()) as Playability;
      assert.equal(manifest.fileId, fileId);
      assert.equal(manifest.path, "direct");

      const download = origin + downloadPath(fileId);
      const headers = { Authorization: `Bearer ${cookie.slice(cookie.indexOf("=") + 1)}` };
      const info = await fetch(`${download}/info`, { headers, signal: AbortSignal.timeout(5000) });
      assert.equal(info.status, 200);
      const metadata = (await info.json()) as { filename: string; size: number };
      assert.equal(metadata.filename, basename(fixture));
      const original = await Bun.file(fixture).arrayBuffer();
      assert.equal(metadata.size, original.byteLength);
      const file = await fetch(download, { headers, signal: AbortSignal.timeout(5000) });
      assert.equal(file.status, 200);
      assert.match(file.headers.get("Content-Disposition") ?? "", /^attachment;/);
      assert.deepEqual(await file.arrayBuffer(), original);
      const resumed = await fetch(download, {
        headers: { ...headers, Range: "bytes=128-" },
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(resumed.status, 206);
      assert.deepEqual(await resumed.arrayBuffer(), original.slice(128));
      for (const [validator, status] of [
        [resumed.headers.get("ETag") ?? "", 206],
        ['"another-version"', 200],
      ] as const) {
        const partial = await fetch(download, {
          headers: { ...headers, Range: "bytes=128-", "If-Range": validator },
          signal: AbortSignal.timeout(5000),
        });
        assert.equal(partial.status, status, "Only an unchanged file should resume.");
        await partial.body?.cancel();
      }

      const stream = await request(
        `/stream/${fileId}`,
        undefined,
        new Headers({ Range: "bytes=0-127" }),
      );
      assert.equal(stream.status, 206);
      assert.match(stream.headers.get("Content-Range") ?? "", /^bytes 0-127\/\d+$/);
      assert.equal(stream.headers.get("Content-Type"), "video/mp4");
      const expected = await Bun.file(fixture).slice(0, 128).arrayBuffer();
      assert.deepEqual(
        await stream.arrayBuffer(),
        expected,
        "Streamed bytes should match the source.",
      );
      async function recentScans() {
        const status = (await (await request("/server/status")).json()) as {
          recentScans: Array<{ id: number; status: string }>;
        };
        return status.recentScans;
      }

      const firstScan = await waitFor("the initial scan to finish", async () => {
        const [scan] = await recentScans();
        return scan?.status === "done" ? scan : undefined;
      });
      const catalog = (await (await request(`/items?libraryId=${library.id}`)).json()) as {
        items: ItemCard[];
      };
      const conversionItem = catalog.items.find(({ name }) => name === "Flux Conversion Test");
      assert.ok(conversionItem, "The conversion fixture should be in the scanned library.");
      const conversionDetail = async () =>
        (await (await request(`/items/${conversionItem.id}`)).json()) as TitleDetail;
      const { file: conversionFile } = await conversionDetail();
      assert.ok(conversionFile);
      assert.equal(
        conversionFile.optimization?.status,
        "none",
        "Scanning should leave conversion idle.",
      );
      const conversionId = conversionFile.fileId;
      const originalBytes = await Bun.file(conversionFixture).arrayBuffer();
      async function checkNativeDirectPlay() {
        const native = (await (
          await request(`/play/${conversionId}?native=1`)
        ).json()) as Playability;
        assert.equal(native.path, "direct");
        assert.equal(native.native?.streamUrl, `/api/stream/${conversionId}/original`);
        const original = await request(
          `/stream/${conversionId}/original`,
          undefined,
          new Headers({ Range: "bytes=0-127" }),
        );
        assert.equal(original.status, 206);
        assert.equal(original.headers.get("X-Flux-Source"), "original");
        assert.deepEqual(await original.arrayBuffer(), originalBytes.slice(0, 128));
      }

      const oldBulkCall = (await (await request("/optimize/run", {})).json()) as {
        requested: number;
      };
      assert.equal(oldBulkCall.requested, 0, "The old bulk endpoint should leave conversion idle.");
      const playability = (await (
        await request(`/playability/${conversionId}`)
      ).json()) as Playability;
      assert.equal(playability.path, "transcode");
      assert.equal(
        (await conversionDetail()).file?.optimization?.status,
        "none",
        "Checking playability should leave conversion idle.",
      );

      const remuxItem = catalog.items.find(({ name }) => name === "Flux Packet Test");
      assert.ok(
        remuxItem,
        `Missing the remux fixture. Scanned titles: ${catalog.items.map(({ name }) => name).join(", ")}.`,
      );
      const remuxDetail = (await (await request(`/items/${remuxItem.id}`)).json()) as TitleDetail;
      assert.ok(remuxDetail.file, "The remux fixture should have a playback ID.");
      const remuxId = remuxDetail.file.fileId;

      const settings = (await (await request("/settings")).json()) as {
        settings: { prepareBeforePlaying: boolean };
      };
      assert.equal(
        settings.settings.prepareBeforePlaying,
        false,
        "Existing configurations should default to live conversion.",
      );
      const live = (await (await request(`/play/${conversionId}?audio=1`)).json()) as Playability;
      assert.equal(live.path, "transcode");
      assert.equal(live.selectedAudioIndex, 1);
      assert.equal(live.optimization?.status, "none");
      const liveVideo = await request(
        `/stream/${conversionId}/transcode?start=0.625&audio=1`,
        undefined,
        new Headers({ Range: "bytes=0-" }),
      );
      assert.equal(liveVideo.status, 200);
      assert.equal(liveVideo.headers.get("Content-Type"), "video/mp4");
      assert.equal(liveVideo.headers.get("X-Flux-Source"), "transcode");
      const liveBytes = Buffer.from(await liveVideo.arrayBuffer());
      assert.ok(liveBytes.includes("moof"), "Live conversion should emit fragmented MP4.");
      const decoded = Bun.spawnSync(
        [ffmpeg, "-hide_banner", "-loglevel", "info", "-i", "pipe:0", "-f", "null", "-"],
        { stdin: liveBytes, stderr: "pipe" },
      );
      assert.equal(decoded.exitCode, 0, decoded.stderr.toString());
      assert.match(
        decoded.stderr.toString(),
        /Audio: aac.*48000 Hz/,
        "Live conversion should use the selected alternate audio.",
      );
      assert.match(
        decoded.stderr.toString(),
        /time=00:00:01\./,
        "The live stream should begin at the requested offset.",
      );

      const liveRemux = (await (await request(`/play/${remuxId}`)).json()) as Playability;
      assert.equal(liveRemux.path, "remux");
      assert.equal(liveRemux.optimization?.status, "none");
      const packed = await request(`/stream/${remuxId}/remux`);
      assert.equal(packed.headers.get("X-Flux-Source"), "remux");
      assert.ok(Buffer.from(await packed.arrayBuffer()).includes("moof"));
      assert.deepEqual(
        await readdir(join(data, "optimized")),
        [],
        "Live playback should leave the preparation cache empty.",
      );

      // Lower qualities: a 720p source offers 480p and 360p live conversions.
      const qualityItem = catalog.items.find(({ name }) => name === "Flux Quality Test");
      assert.ok(qualityItem, "The quality fixture should be in the scanned library.");
      const qualityId = ((await (await request(`/items/${qualityItem.id}`)).json()) as TitleDetail)
        .file?.fileId;
      assert.ok(qualityId);
      const originalQuality = (await (await request(`/play/${qualityId}`)).json()) as Playability;
      assert.equal(originalQuality.path, "direct");
      assert.equal(originalQuality.selectedQuality, "original");
      assert.deepEqual(
        originalQuality.qualities?.map(({ id }) => id),
        ["original", "480", "360"],
      );
      assert.deepEqual(
        ((await (await request(`/play/${fileId}`)).json()) as Playability).qualities,
        [],
        "A tiny source has nothing lower to offer.",
      );
      const scaledManifest = (await (
        await request(`/play/${qualityId}?quality=360`)
      ).json()) as Playability;
      assert.equal(scaledManifest.path, "transcode");
      assert.equal(scaledManifest.selectedQuality, "360");
      const ignoredTier = (await (
        await request(`/play/${qualityId}?quality=1080`)
      ).json()) as Playability;
      assert.equal(
        ignoredTier.selectedQuality,
        "original",
        "An unavailable tier falls back to the original.",
      );
      const scaled = await request(`/stream/${qualityId}/transcode?quality=360&start=0.5`);
      assert.equal(scaled.headers.get("X-Flux-Source"), "transcode");
      const scaledBytes = Buffer.from(await scaled.arrayBuffer());
      assert.ok(scaledBytes.includes("moof"), "A quality stream should be fragmented MP4.");
      const scaledProbe = Bun.spawnSync(
        [ffmpeg, "-hide_banner", "-loglevel", "info", "-i", "pipe:0", "-f", "null", "-"],
        { stdin: scaledBytes, stderr: "pipe" },
      );
      assert.equal(scaledProbe.exitCode, 0, scaledProbe.stderr.toString());
      assert.match(
        scaledProbe.stderr.toString(),
        /Video: h264.* 640x360/,
        "The 360p stream should be scaled down.",
      );
      const refused = await fetch(`${origin}/api/stream/${qualityId}/transcode?quality=1080`, {
        headers: cookie ? { Cookie: cookie } : {},
        signal: AbortSignal.timeout(5_000),
      });
      assert.equal(refused.status, 422, "A tier above the source must be refused.");
      await refused.body?.cancel();

      const optedIn = (await (
        await request("/settings", { prepareBeforePlaying: true }, undefined, "PUT")
      ).json()) as typeof settings;
      assert.equal(optedIn.settings.prepareBeforePlaying, true);
      const beforePlaying = (await (
        await request(`/playability/${conversionId}`)
      ).json()) as Playability;
      assert.equal(beforePlaying.path, "unsupported");
      const scaledWhilePreparing = (await (
        await request(`/play/${qualityId}?quality=480`)
      ).json()) as Playability;
      assert.equal(
        scaledWhilePreparing.path,
        "transcode",
        "Lower qualities stay live even when preparation is required.",
      );

      await (await request("/optimize/cancel", {})).body?.cancel();
      await checkNativeDirectPlay();
      assert.equal(
        (await conversionDetail()).file?.optimization?.status,
        "none",
        "Native direct play must leave the preparation queue idle.",
      );
      const queued = (await (await request(`/play/${conversionId}`)).json()) as Playability;
      assert.equal(queued.path, "unsupported");
      assert.equal(queued.optimization?.status, "queued");
      assert.equal(queued.optimization?.queuePosition, 1);
      await (await request("/optimize/resume", {})).body?.cancel();

      const prepared = await waitFor("on-demand conversion", async () => {
        const play = (await (await request(`/play/${conversionId}`)).json()) as Playability;
        assert.notEqual(
          play.optimization?.status,
          "failed",
          play.optimization?.error ?? "Conversion failed.",
        );
        return play.path === "direct" ? play : undefined;
      });
      assert.equal(prepared.optimization?.status, "done");
      const converted = await request(
        `/stream/${conversionId}`,
        undefined,
        new Headers({ Range: "bytes=0-127" }),
      );
      assert.equal(converted.status, 206);
      assert.equal(converted.headers.get("X-Flux-Source"), "optimized");
      assert.equal(converted.headers.get("Content-Type"), "video/mp4");
      await converted.body?.cancel();
      await checkNativeDirectPlay();
      assert.deepEqual(
        await Bun.file(conversionFixture).arrayBuffer(),
        originalBytes,
        "Legacy replacement settings must leave originals intact.",
      );
      assert.ok(
        !(await readdir(media)).includes(".flux"),
        "Legacy storage settings must not create a media-side cache.",
      );
      const copies = await readdir(join(data, "optimized"));
      assert.equal(
        copies.filter((name) => name.endsWith(".mp4")).length,
        1,
        "Only the requested conversion belongs in the server cache.",
      );

      // Model a full cache without writing a 10 GiB fixture.
      const database = new Database(join(data, "library.sqlite"));
      try {
        database.exec("PRAGMA busy_timeout = 5000");
        database
          .query("UPDATE media_files SET optimized_size = ? WHERE id = ?")
          .run(10 * 1024 ** 3, conversionId);
        database
          .query("UPDATE playback_sessions SET status = 'ended' WHERE file_id = ?")
          .run(conversionId);
      } finally {
        database.close();
      }
      const remux = await waitFor("on-demand remux", async () => {
        const play = (await (await request(`/play/${remuxId}`)).json()) as Playability;
        return play.optimization?.status === "done" ? play : undefined;
      });
      assert.equal(remux.optimization?.mode, "remux");
      await waitFor("eviction of the older cached copy", async () =>
        (await conversionDetail()).file?.optimization?.status === "none" ? true : undefined,
      );
      assert.equal(
        (await readdir(join(data, "optimized"))).filter((name) => name.endsWith(".mp4")).length,
        1,
      );
      await (
        await request("/settings", { prepareBeforePlaying: false }, undefined, "PUT")
      ).body?.cancel();
      const liveAgain = (await (await request(`/play/${conversionId}`)).json()) as Playability;
      assert.equal(liveAgain.path, "transcode");
      assert.equal(liveAgain.optimization?.status, "none");
      const cached = (await (await request(`/play/${remuxId}`)).json()) as Playability;
      assert.equal(
        cached.path,
        "direct",
        "Existing prepared copies should still be reused in live mode.",
      );
      await (
        await request("/progress", { itemId: item.id, position: 1, duration: 2 })
      ).body?.cancel();
      const modified = new Date(Date.now() - 60_000);
      await utimes(fixture, modified, modified);
      await (await request(`/libraries/${library.id}/scan`, {})).body?.cancel();
      await waitFor("the rescan to finish", async () => {
        const [scan] = await recentScans();
        return scan && scan.id > firstScan.id && scan.status === "done" ? scan : undefined;
      });
      const rescanned = (await (await request(`/items/${item.id}`)).json()) as TitleDetail;
      assert.equal(rescanned.file?.fileId, fileId, "A rescan should preserve the file ID.");
      assert.equal(rescanned.item.watch?.position, 1, "A rescan should preserve watch progress.");
      // Learned skip-intro/recap behavior endpoint round-trip.
      const skipsBefore = (await (await request(`/skip-segments/${fileId}`)).json()) as {
        seriesKey?: string | null;
        behavior?: { intro?: { skipCount: number; autoSkip: boolean } };
      };
      assert.ok(skipsBefore.seriesKey, "Skip segments payload should include seriesKey.");
      assert.equal(skipsBefore.behavior?.intro?.autoSkip, false);
      for (let i = 1; i <= 3; i++) {
        const res = (await (
          await request(`/skip-segments/${fileId}/behavior`, { kind: "intro", action: "skip" })
        ).json()) as {
          skipCount: number;
          autoSkip: boolean;
        };
        assert.equal(res.skipCount, i);
        assert.equal(res.autoSkip, i >= 3);
      }
      const skipsAfter = (await (await request(`/skip-segments/${fileId}`)).json()) as {
        behavior?: { intro?: { skipCount: number; autoSkip: boolean } };
      };
      assert.equal(skipsAfter.behavior?.intro?.autoSkip, true);
      const watchedBack = (await (
        await request(`/skip-segments/${fileId}/behavior`, { kind: "intro", action: "watch" })
      ).json()) as {
        skipCount: number;
        watchCount: number;
        autoSkip: boolean;
      };
      assert.equal(watchedBack.skipCount, 1);
      assert.equal(watchedBack.watchCount, 1);
      assert.equal(watchedBack.autoSkip, false);

      console.log("Rescan preserved the item, file and watch progress.");
      console.log(
        "Playback smoke passed (browser and native direct play, live conversion and remux, opt-in preparation, cache eviction, byte-range streams, original and resumed downloads).",
      );
    } catch (error) {
      console.error(await Bun.file(logPath).text());
      throw error;
    } finally {
      if (server.exitCode === null) server.kill("SIGTERM");
      const deadline = setTimeout(() => server.kill("SIGKILL"), 5_000);
      try {
        await server.exited;
      } finally {
        clearTimeout(deadline);
      }
    }
  } finally {
    await output.close();
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
