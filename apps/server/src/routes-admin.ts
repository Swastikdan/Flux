import { devAdminUsesDefaultPassword, setupState } from "./accounts";
import { requestUser } from "./auth";
import { canAccessItem } from "./access";
/// Admin routes (PRD 5.1, 5.2, 9).
///
/// Loopback-only per PRD 5.10: settings + TMDB test, server-side folder
/// browsing, library management, scan control with SSE progress, and crash
/// reports. The guard reads the socket address, which cannot be spoofed by
/// request headers.
import { Elysia, t } from "elysia";
import { readdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { db, q, run, type Row } from "./db";
import { getConfig, save, redactedView } from "./config";
import { setLogLevel, getLogLevel, log } from "./logger";
import { APP_VERSION, crashDir } from "./crash";
import { clearTmdbCache, testToken } from "./tmdb";
import { denyIfNotLocal, isAdminContext, apiError } from "./essentials";
import { tokenFromRequest, verifyToken } from "./auth";
import { startScan, currentScan, onScanProgress } from "./scan";
import { cancelOptimization, clearOptimizerCache, enqueueMissingOptimizations, optimizerStatus, pauseOptimizer, resumeOptimizer } from "./optimize";
import { VIDEO_EXTENSIONS } from "./parse";
import { getServerId } from "./server-identity";
import { resolveArtworkDir, resolveOptimizedDir, resolveTrickplayDir } from "./paths";
import { getLiveBinding } from "./runtime";
import { refreshMissingSkipSegments } from "./skip-segments";
import { listSessions, stopSession } from "./sessions";
import { enqueueMissingTrickplay, trickplayStatus } from "./trickplay";
import { invalidateSearchIndex } from "./search-index";

const startedAt = Date.now();

// --- helpers -----------------------------------------------------------------

function sseHeaders(): HeadersInit {
  return {
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream",
  };
}

function expandPath(raw: string): string {
  if (raw === "~") return homedir();
  if (raw.startsWith("~" + sep)) return join(homedir(), raw.slice(2));
  return isAbsolute(raw) ? resolve(raw) : homedir();
}

interface FolderEntry { name: string; path: string; isDirectory: boolean; hasVideos: boolean }

/** List one directory for the server-side folder browser. */
async function listFolder(target: string): Promise<FolderEntry[]> {
  let dirents: import("node:fs").Dirent[] = [];
  try {
    dirents = await readdir(target, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: FolderEntry[] = [];
  for (const d of dirents) {
    if (d.name.startsWith(".")) continue;
    const childPath = join(target, d.name);
    let hasVideos = false;
    if (d.isDirectory()) {
      // A quick peek: mark roots that plausibly contain media.
      try {
        const children = await readdir(childPath);
        hasVideos = children.some((c) =>
          VIDEO_EXTENSIONS.has(c.slice(c.lastIndexOf(".")).toLowerCase()));
      } catch { /* unreadable folders still render in the picker */ }
      out.push({ name: d.name, path: childPath, isDirectory: true, hasVideos });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Crash report listing plus stored timestamps from the filenames. */
async function listCrashFiles(): Promise<Array<{ id: string; ts: string }>> {
  try {
    const files = await readdir(crashDir());
    return files
      .filter((f) => f.endsWith(".json") && f.startsWith("crash-"))
      .sort()
      .reverse()
      .map((name) => ({
        id: name.replace(/\.json$/, ""),
        ts: name.slice("crash-".length, -".json".length) || name,
      }));
  } catch {
    return [];
  }
}

// --- routes ------------------------------------------------------------------

export const adminRoutes = new Elysia({ prefix: "/api", normalize: "typebox" })
  /** Read-only status for both admin and viewer shells. */
  .get("/server/status", async (ctx) => {
    const cfg = await getConfig();
    const credential = tokenFromRequest(ctx.request);
    const authenticated = Boolean(credential && verifyToken(credential));
    const hasLibraries = Boolean(q<Row>("SELECT id FROM libraries LIMIT 1").get());
    // Server onboarding configures the metadata source. Libraries are managed
    // independently, so users can finish setup before adding media folders.
    const { setupComplete, ownerCreated } = setupState();
    // This public probe exists only to identify the server and decide whether
    // pairing is needed. Operational details are for authenticated clients.
    const serverId = getServerId();
    if (!authenticated) return { version: APP_VERSION, serverId, setupComplete, ownerCreated };
    if (requestUser(ctx.request)?.role !== "admin") return { version: APP_VERSION, serverId, setupComplete, ownerCreated, adminAvailable: false };

    const live = getLiveBinding();
    const recentScans = q<Row>(
      "SELECT id, status, files_seen, issues, started_at, finished_at FROM scans ORDER BY id DESC LIMIT 5",
    ).all();
    const hasTmdbToken = Boolean(cfg.tmdbToken);
    return {
      version: APP_VERSION,
      serverId,
      bun: Bun.version,
      startedAt: new Date(startedAt).toISOString(),
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      adminAvailable: isAdminContext(ctx),
      // Report the address the listener actually bound to, not just what is
      // saved: the owner can change the setting while the server is running.
      bind: live.bind || cfg.bindAddress,
      savedBind: cfg.bindAddress,
      restartRequired: Boolean(live.bind) && live.bind !== cfg.bindAddress,
      port: live.port || cfg.port,
      lanUrls: live.lanUrls,
      hasTmdbToken,
      hasLibraries,
      setupComplete,
      ownerCreated,
      scan: currentScan,
      recentScans,
      optimizer: await optimizerStatus({ includeFiles: false }),
    };
  })

  // --- settings (loopback-only) ---------------------------------------------
  .get("/settings", async () => {
    const cfg = await getConfig();
    return { settings: redactedView(cfg), logLevel: getLogLevel() };
  })

  .put("/settings", async ({ body, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    if (
      body.bindAddress === "0.0.0.0" &&
      (await devAdminUsesDefaultPassword())
    ) {
      return apiError(
        "Change the development admin password before enabling LAN access.",
        409,
      );
    }
    const patch: Record<string, unknown> = {};
    if (body.logLevel) setLogLevel(body.logLevel);
    if (body.metadataLanguage) patch.metadataLanguage = body.metadataLanguage;
    if (body.preferredAudioLanguage) patch.preferredAudioLanguage = body.preferredAudioLanguage;
    if (body.metadataRegion) patch.metadataRegion = body.metadataRegion;
    if (body.autoOptimize !== undefined) patch.autoOptimize = body.autoOptimize;
    if (body.skipSegmentsEnabled !== undefined) patch.skipSegmentsEnabled = body.skipSegmentsEnabled;
    if (body.optimizeMaxCacheGb !== undefined) patch.optimizeMaxCacheGb = body.optimizeMaxCacheGb;
    if (body.optimizeStorage !== undefined) patch.optimizeStorage = body.optimizeStorage;
    if (body.replaceOriginal !== undefined) patch.replaceOriginal = body.replaceOriginal;
    if (body.moveOriginalsToTrash !== undefined) patch.moveOriginalsToTrash = body.moveOriginalsToTrash;
    if (body.probeConcurrency !== undefined) patch.probeConcurrency = body.probeConcurrency;
    if (body.bindAddress) patch.bindAddress = body.bindAddress;
    if (body.note !== undefined) patch.note = body.note;
    // Local prefetch preferences stay server-owned in config.json. The client
    // still gates the actual work on being a loopback page.
    if (body.prefetchMaxConcurrent !== undefined) patch.prefetchMaxConcurrent = body.prefetchMaxConcurrent;
    if (body.prefetchMaxCacheMb !== undefined) patch.prefetchMaxCacheMb = body.prefetchMaxCacheMb;
    // Tokens only round-trip when genuinely provided; the UI never echoes the
    // stored value, so "{redacted}" sentinels are ignored.
    if (body.tmdbToken !== undefined && body.tmdbToken.trim() !== ""
      && !body.tmdbToken.startsWith("{")) {
      patch.tmdbToken = body.tmdbToken.trim();
    }
    const cfg = await save(patch);
    if (body.autoOptimize) {
      void enqueueMissingOptimizations().catch(() => {});
    }
    if (body.skipSegmentsEnabled) {
      // Turning markers on should fill the cache without waiting for a rescan.
      void refreshMissingSkipSegments().catch(() => {});
    }
    log.info("server", "settings updated", { logLevel: body.logLevel ?? undefined });
    return { settings: redactedView(cfg) };
  }, {
    body: t.Object({
      logLevel: t.Optional(t.Union([t.Literal("debug"), t.Literal("info"), t.Literal("warn"), t.Literal("error")])),
      metadataLanguage: t.Optional(t.String()),
      preferredAudioLanguage: t.Optional(t.String()),
      metadataRegion: t.Optional(t.String()),
      autoOptimize: t.Optional(t.Boolean()),
      skipSegmentsEnabled: t.Optional(t.Boolean()),
      optimizeMaxCacheGb: t.Optional(t.Numeric()),
      optimizeStorage: t.Optional(t.Union([t.Literal("data"), t.Literal("media")])),
      replaceOriginal: t.Optional(t.Boolean()),
      moveOriginalsToTrash: t.Optional(t.Boolean()),
      probeConcurrency: t.Optional(t.Numeric()),
      tmdbToken: t.Optional(t.String()),
      bindAddress: t.Optional(t.Union([t.Literal("127.0.0.1"), t.Literal("0.0.0.0")])),
      note: t.Optional(t.String()),
      prefetchMaxConcurrent: t.Optional(t.Integer({ minimum: 1, maximum: 10 })),
      prefetchMaxCacheMb: t.Optional(t.Integer({ minimum: 10, maximum: 500 })),
    }),
  })

  .post("/tmdb/cache/clear", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    const removed = clearTmdbCache();
    log.debug("tmdb", "response cache cleared", { removed });
    return { removed };
  })

  /** Backfill intro/recap/credits markers for titles that lack a fresh lookup. */
  .post("/skip-segments/refresh", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    const result = await refreshMissingSkipSegments();
    log.debug("player", "manual skip marker refresh", result);
    return result;
  })

  /** Re-fetch missing age ratings for existing titles (parental controls). */
  .post("/metadata/certifications/backfill", async ({ body, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    const { backfillCertifications } = await import("./hydrate");
    const result = await backfillCertifications(Number(body?.limit ?? 100));
    log.debug("tmdb", "manual certification backfill", result);
    return result;
  }, {
    body: t.Optional(t.Object({ limit: t.Optional(t.Numeric()) })),
  })

  /** Reset the catalog and generated caches while preserving media originals and config.json. */
  .post("/database/reset", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    if (currentScan?.status === "running") {
      return apiError("Wait for the current library scan to finish before resetting Flux data.", 409);
    }
    const optimizer = await optimizerStatus();
    if (optimizer.running) {
      return apiError("Wait for media preparation to finish before resetting Flux data.", 409);
    }

    pauseOptimizer("reset");
    try {
      // Remove prepared copies stored beside media before the catalog rows
      // disappear, so a reset does not leave orphaned MP4s in media folders.
      await clearOptimizerCache();
      const counts = {
        libraries: Number(q<{ n: number }>("SELECT COUNT(*) AS n FROM libraries").get()?.n ?? 0),
        files: Number(q<{ n: number }>("SELECT COUNT(*) AS n FROM media_files").get()?.n ?? 0),
        titles: Number(q<{ n: number }>("SELECT COUNT(*) AS n FROM items").get()?.n ?? 0),
      };
      db.exec("BEGIN IMMEDIATE");
      try {
        run("DELETE FROM media_files");
        run("DELETE FROM items");
        invalidateSearchIndex();
        run("DELETE FROM scans");
        run("DELETE FROM people");
        clearTmdbCache();
        const hasLocalArtwork = q<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'local_artwork'",
        ).get();
        if (hasLocalArtwork) run("DELETE FROM local_artwork");
        run("DELETE FROM sqlite_sequence WHERE name IN ('items','media_files','people','videos','scans')");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }

      await Promise.all([
        rm(resolveArtworkDir(), { recursive: true, force: true }),
        rm(resolveOptimizedDir(), { recursive: true, force: true }),
        rm(resolveTrickplayDir(), { recursive: true, force: true }),
      ]);
      log.warn("server", "local Flux data reset", counts);
      return { ok: true, ...counts };
    } finally {
      resumeOptimizer("reset");
    }
  })

  /** Active and recent playback sessions for the admin dashboard. */
  .get("/admin/sessions", (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    return listSessions();
  })

  /** Request that a live session stop on its next progress heartbeat. */
  .post("/admin/sessions/:id/stop", (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    if (!stopSession(Number(ctx.params.id)))
      return apiError("Playback session not found.", 404);
    return { ok: true as const };
  }, { params: t.Object({ id: t.Numeric() }) })

  /** Trickplay thumbnail coverage and the background extraction queue. */
  .get("/admin/trickplay/status", (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    return trickplayStatus();
  })

  /** Pre-generate scrub thumbnails for every probed file, including failures. */
  .post("/admin/trickplay/run", (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    const requested = enqueueMissingTrickplay(true);
    log.debug("media", "manual trickplay generation requested", { requested });
    return { ...trickplayStatus(), requested };
  })

  /** Preparation queue state: what is running, how far along, cache size. */
  .get("/optimize/status", async () => optimizerStatus())

  /** Stop CPU-intensive preparation and hold the queue until explicitly resumed. */
  .post("/optimize/cancel", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    await cancelOptimization();
    return optimizerStatus();
  })
  .post("/optimize/resume", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    resumeOptimizer("manual");
    return optimizerStatus();
  })

  /** Queue every probed file again, including previous failures. */
  .post("/optimize/run", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    resumeOptimizer("manual");
    const requested = await enqueueMissingOptimizations({ includeFailed: true });
    log.debug("optimizer", "manual preparation run requested", { queued: requested });
    return { ...(await optimizerStatus()), requested };
  })

  /** Delete every prepared copy; the originals are untouched. */
  .post("/optimize/clear", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    const removed = await clearOptimizerCache();
    log.debug("optimizer", "prepared copies cleared", { removed });
    return { removed };
  })

  /** "Test TMDB token": success message or the exact failure (PRD 5.1). */
  .post("/settings/tmdb/test", async (ctx) => {
    const denied = denyIfNotLocal(ctx);
    if (denied) return denied;
    return await testToken();
  })

  /**
   * Server-side folder browser (PRD 10.1): browses the machine running
   * Flux. The UI must never imply this is a browser-side file picker.
   */
  .get("/local-folders", async ({ query, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    const target = expandPath(query.path || "~");
    try {
      let isDirectory = true;
      try {
        const st = await stat(target);
        isDirectory = st.isDirectory();
      } catch {
        // If stat is restricted on special macOS folders, still attempt to list
      }
      if (!isDirectory) {
        return apiError(`${target} is not a directory`);
      }
      const entries = await listFolder(target);
      const parent = target.length > sep.length ? join(target, "..") : null;
      return { path: target, parent, entries };
    } catch (err) {
      return Response.json(
        { error: `Cannot browse ${target}: ${err instanceof Error ? err.message : String(err)}` },
        { status: 400 },
      );
    }
  }, { query: t.Object({ path: t.Optional(t.String()) }) })

  // --- libraries (loopback-only per PRD 5.10) --------------------------------
  .get("/libraries", async (ctx) => {
    const user = requestUser(ctx.request);
    if (!isAdminContext(ctx)) {
      const libraries = q<Row>("SELECT * FROM libraries ORDER BY id").all().flatMap(library => {
        const visible = q<Row>("SELECT id,kind,match_status FROM items WHERE library_id=? AND kind IN ('movie','series')").all(library.id).filter(item => canAccessItem(user, Number(item.id)));
        return visible.length ? [{ id: Number(library.id), name: String(library.name), type: String(library.type), language: String(library.language), paths: [], counts: { items: visible.filter(item => item.match_status === "matched").length, review: 0, unmatched: 0 } }] : [];
      });
      return { libraries };
    }
    const rows = q<Row>("SELECT * FROM libraries ORDER BY id").all();
    return {
      libraries: rows.map((row) => {
        const id = Number(row.id);
        const count = (status: string): number => {
          const r = q<Row>(
            "SELECT COUNT(*) as n FROM items WHERE library_id = ? AND kind IN ('movie','series')" +
            " AND match_status = ?",
          ).get(id, status);
          return Number(r?.n ?? 0);
        };
        return {
          id,
          name: String(row.name),
          type: String(row.type),
          language: String(row.language),
          paths: q<Row>("SELECT path FROM library_paths WHERE library_id = ?")
            .all(id).map((p) => String(p.path)),
          counts: {
            items: count("matched"),
            review: count("review"),
            unmatched: count("unmatched"),
          },
        };
      }),
    };
  })

  .post("/libraries", async ({ body, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;

    // Validate each root: exists, readable, not overlapping another library.
    const existing = q<Row>("SELECT path FROM library_paths").all().map((r) => String(r.path));
    const resolvedPaths: string[] = [];
    for (const rawPath of body.paths) {
      const current = expandPath(rawPath);
      let exists = false;
      try {
        const st = await stat(current);
        exists = st.isDirectory();
      } catch {
        try {
          await readdir(current);
          exists = true;
        } catch {}
      }
      if (!exists) {
        return Response.json(
          { error: `Path does not exist or is not a directory: ${rawPath}` },
          { status: 400 },
        );
      }
      const overlap = existing.find((e) =>
        e === current || current.startsWith(e + sep) || e.startsWith(current + sep));
      if (overlap) {
        return Response.json(
          { error: `This path overlaps an existing library root (${overlap})` },
          { status: 400 },
        );
      }
      existing.push(current);
      resolvedPaths.push(current);
    }

    run("INSERT INTO libraries (name, type, language) VALUES (?,?,?)",
      body.name.trim(), body.type, body.language ?? "en-US");
    const created = q<Row>("SELECT id FROM libraries ORDER BY id DESC LIMIT 1").get() as Row;
    const id = Number(created.id);
    for (const path of resolvedPaths) {
      q("INSERT INTO library_paths (library_id, path) VALUES (?,?)").run(id, path);
    }
    log.info("scanner", "library added", { name: body.name, paths: resolvedPaths });
    // Scan immediately so the setup flow feels complete (PRD 10.1).
    startScan([id]);
    return { id };
  }, {
    body: t.Object({
      name: t.String({ minLength: 1 }),
      type: t.Union([t.Literal("movies"), t.Literal("tv")]),
      language: t.Optional(t.String()),
      paths: t.Array(t.String({ minLength: 1 }), { minLength: 1 }),
    }),
  })

  .patch("/libraries/:id", async ({ params, body, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return apiError("Invalid library id.");
    }
    const library = q<Row>("SELECT id, language FROM libraries WHERE id = ?").get(id);
    if (!library) return apiError("Library not found.", 404);
    const name = body.name.trim();
    if (!name) return apiError("Enter a library name.");
    const previousLanguage = String(library.language ?? "en-US");
    const language = body.language?.trim() || previousLanguage;

    const otherPaths = q<Row>("SELECT path FROM library_paths WHERE library_id != ?").all(id)
      .map((row) => String(row.path));
    const paths = [...new Set(body.paths.map(expandPath))];
    const resolvedPaths: string[] = [];
    for (const current of paths) {
      let exists = false;
      try {
        exists = (await stat(current)).isDirectory();
      } catch {
        try {
          await readdir(current);
          exists = true;
        } catch {}
      }
      if (!exists) {
        return apiError(`Path does not exist or is not a directory: ${current}`);
      }
      const overlap = otherPaths.find((existing) =>
        existing === current || current.startsWith(existing + sep) || existing.startsWith(current + sep));
      if (overlap) {
        return apiError(`This path overlaps another library root (${overlap})`);
      }
      otherPaths.push(current);
      resolvedPaths.push(current);
    }

    run("UPDATE libraries SET name = ?, type = ?, language = ? WHERE id = ?", name, body.type, language, id);
    run("DELETE FROM library_paths WHERE library_id = ?", id);
    for (const path of resolvedPaths) {
      q("INSERT INTO library_paths (library_id, path) VALUES (?, ?)").run(id, path);
    }
    log.info("scanner", "library updated", { id, name, type: body.type, language, paths: resolvedPaths });
    if (language !== previousLanguage) {
      void import("./hydrate")
        .then(({ refreshLibraryMetadata }) => refreshLibraryMetadata(id))
        .catch((error) => log.warn("tmdb", "library language refresh failed", {
          id, message: error instanceof Error ? error.message : String(error),
        }));
    }
    startScan([id]);
    return { ok: true as const };
  }, {
    params: t.Object({ id: t.Numeric() }),
    body: t.Object({
      name: t.String({ minLength: 1 }),
      type: t.Union([t.Literal("movies"), t.Literal("tv")]),
      language: t.Optional(t.String()),
      paths: t.Array(t.String({ minLength: 1 }), { minItems: 1 }),
    }),
  })

  /** Removing a library deletes its records only — media is never touched. */
  .delete("/libraries/:id", async ({ params, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    q("DELETE FROM libraries WHERE id = ?").run(Number(params.id));
    log.info("scanner", "library removed", { id: Number(params.id) });
    return { ok: true };
  })

  .post("/libraries/:id/scan", async ({ params, server, request }) => {
    const denied = denyIfNotLocal({ server, request });
    if (denied) return denied;
    const id = Number(params.id);
    const scanId = startScan([id]);
    if (scanId == null && currentScan) {
      return { alreadyRunning: true, scanId: currentScan.scanId };
    }
    return { scanId };
  })

  /**
   * SSE scan progress (PRD 9). Sends the current snapshot (if it matches),
   * then every update, and closes when that scan finishes.
   */
  .get("/scans/:id/events", ({ params }) => {
    const wanted = Number(params.id);
    const encoder = new TextEncoder();
    let live = true;
    const stream = new ReadableStream({
      start(controller) {
        const push = (event: object) => {
          if (!live) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            live = false;
          }
        };
        const unsubscribe = onScanProgress((p) => {
          if (p.scanId !== wanted) return;
          push(p);
          if (p.status !== "running") {
            live = false;
            try { controller.close(); } catch { /* already closed */ }
            unsubscribe();
          }
        });
        if (currentScan) push(currentScan);
        else {
          live = false;
          try { controller.close(); } catch { /* already closed */ }
        }
      },
      cancel() { live = false; },
    });
    return new Response(stream, { headers: sseHeaders() });
  });
