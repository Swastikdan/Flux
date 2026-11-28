import { lanCertificate } from "./lan-tls";
import { advertiseServer } from "./discovery";
/// Flux entrypoint (PRD 4, 7, 12).
///
/// Boot order matters: crash handlers → migrations → config → HTTP. Shutdown
/// finishes in-flight writes (PRD 5.1), closes the media worker and the log
/// handle. Static SPA serving lives in `app.ts` so dev and prod share code.
import { runMigrations } from "./db";
import { initConfig } from "./config";
import { installCrashHandlers, APP_VERSION } from "./crash";
import { prepareLogDir, log, closeLog, setLogLevel } from "./logger";
import { buildApp } from "./app";
import { shutdownWorker } from "./worker-host";
import { startOptimizer, stopOptimizer } from "./optimize";
import { resetInterruptedTrickplay, shutdownTrickplay } from "./trickplay";
import type { Level } from "./logger";
import { networkInterfaces } from "node:os";
import { migrateLegacyPackagedData } from "./paths";
import { setLiveBinding } from "./runtime";
import { startPeriodicLibraryScan } from "./scan";

/// Name the backend explicitly in CLI output: this artifact is Flux Server,
/// not the combined Flux app, and a headless binary has no GUI icon to explain
/// that. `--version` also checks a built artifact without booting the database,
/// migrations or the media worker.
function printServerCli(argv: string[]): boolean {
  const wantsVersion = argv.includes("--version") || argv.includes("-v");
  const wantsHelp = argv.includes("--help") || argv.includes("-h");
  if (!wantsVersion && !wantsHelp) return false;

  console.log(`Flux Server ${APP_VERSION}`);
  if (wantsVersion) return true;

  console.log("");
  console.log("Usage: flux-server [options]");
  console.log("");
  console.log("Options:");
  console.log("  -v, --version   Print the Flux Server version and exit");
  console.log(
    "      --no-ui     Serve the API only; disable browser UI and static assets",
  );
  console.log(
    "      --dev-admin Create the one-time development owner admin/admin",
  );
  console.log("  -h, --help      Print this help and exit");
  console.log("");
  console.log("Environment:");
  console.log(
    "  FLUX_NO_UI             1 disables browser UI (same as --no-ui)",
  );
  console.log(
    "  FLUX_DEV_ADMIN         1 enables the --dev-admin bootstrap",
  );
  console.log("  PORT                    Listen port (default 8765)");
  console.log("  FLUX_DATA_DIR          Data and database directory");
  console.log("  FLUX_LOG_LEVEL         debug | info | warn | error");
  console.log(
    "  FLUX_ALLOWED_ORIGINS   Exact HTTPS client origins allowed to call the API",
  );
  return true;
}

async function bootstrap(): Promise<void> {
  if (printServerCli(process.argv.slice(2))) {
    process.exit(0);
  }
  const isMediaWorker =
    process.argv.includes("--worker=media") ||
    process.argv.some(
      (a) => a.endsWith("media-worker.ts") || a.endsWith("media-worker"),
    );
  const isOptimizeWorker =
    process.argv.includes("--worker=optimize") ||
    process.argv.some(
      (a) => a.endsWith("optimize-worker.ts") || a.endsWith("optimize-worker"),
    );

  if (isMediaWorker) {
    await import("./media-worker");
  } else if (isOptimizeWorker) {
    await import("./optimize-worker");
  } else {
    installCrashHandlers();
    prepareLogDir();
    await main();
  }
}

bootstrap().catch((err) => {
  log.error("server", "failed to start", {
    message: err instanceof Error ? err.message : String(err),
  });
  console.error(err);
  process.exit(1);
});

async function main(): Promise<void> {
  await migrateLegacyPackagedData();
  await runMigrations();
  const cfg = await initConfig();
  const envLevel = Bun.env.FLUX_LOG_LEVEL as Level | undefined;
  setLogLevel(envLevel ?? cfg.logLevel);

  const lanEnabled =
    !process.env.FLUX_LOCAL_ONLY && cfg.bindAddress === "0.0.0.0";

  // A dev bootstrap marker can outlive the flag (the account is one-time and
  // never reset). If LAN is later enabled, say so loudly even when the flag is
  // not passed on this boot.
  if (lanEnabled) {
    try {
      const { devAdminUsesDefaultPassword } = await import("./accounts");
      if (await devAdminUsesDefaultPassword()) {
        console.warn(
          "⚠ A development admin account exists while LAN access is enabled; change its password or disable LAN.",
        );
        log.warn("server", "dev admin account exists with LAN enabled");
      }
    } catch {
      /* an ancient DB without the marker table; the flag path reports it */
    }
  }

  const devAdminRequested =
    process.argv.includes("--dev-admin") ||
    ["1", "true", "yes"].includes(
      String(Bun.env.FLUX_DEV_ADMIN ?? "").toLowerCase(),
    );
  if (devAdminRequested) {
    if (process.env.FLUX_DESKTOP === "1") {
      // The desktop shell must keep working even if the environment leaks the
      // flag; never create weak credentials in its data directory.
      console.warn("▸ FLUX_DEV_ADMIN ignored in desktop mode.");
      log.warn("server", "FLUX_DEV_ADMIN ignored in desktop mode");
    } else {
      // The bootstrap is a development convenience, so gate it to the Bun dev
      // server on loopback: packaged binaries, production mode and LAN mode
      // refuse instead of silently creating admin/admin.
      const isBunDevServer =
        /(^|[/\\])bun(\.exe)?$/.test(process.execPath) &&
        /(^|[/\\])src[/\\]main\.ts$/.test(process.argv[1] ?? "");
      if (!isBunDevServer) {
        throw new Error(
          "Refusing --dev-admin: only the Bun dev server supports it. Run `bun run dev:admin`.",
        );
      }
      if (process.env.NODE_ENV === "production") {
        throw new Error("Refusing --dev-admin: NODE_ENV=production.");
      }
      if (lanEnabled) {
        throw new Error(
          "Refusing --dev-admin: LAN access is enabled. Disable LAN access or run without the flag.",
        );
      }
      const { ensureDevAdmin } = await import("./accounts");
      const outcome = await ensureDevAdmin();
      if (outcome.created) {
        console.log(
          "▸ Dev admin created: admin / admin (one-time, development only)",
        );
        log.warn("server", "dev admin created with default credentials");
      } else if (outcome.alreadyApplied) {
        console.log(
          "▸ Dev admin bootstrap already applied; account left unchanged.",
        );
      } else if (outcome.usernameTaken) {
        console.warn(
          "▸ Dev admin skipped: a user named admin already exists; account left unchanged.",
        );
      }
    }
  }

  // Maintenance: upgrade artwork URLs, link matched series episodes, clear stale image config
  try {
    const { run, q } = await import("./db");
    run(
      `UPDATE artwork SET url = replace(url, '/t/p/w300/', '/t/p/w1280/') WHERE kind = 'backdrop' AND url LIKE '%/t/p/w300/%'`,
    );
    run(
      `UPDATE artwork SET url = replace(url, '/t/p/w342/', '/t/p/w780/') WHERE kind = 'poster' AND url LIKE '%/t/p/w342/%'`,
    );
    run(
      `UPDATE artwork SET url = replace(url, '/t/p/w185/', '/t/p/w780/') WHERE kind = 'poster' AND url LIKE '%/t/p/w185/%'`,
    );
    run(
      `UPDATE artwork SET url = replace(url, '/t/p/w92/', '/t/p/w300/') WHERE kind = 'thumb' AND url LIKE '%/t/p/w92/%'`,
    );
    run(
      `UPDATE artwork SET url = replace(url, '/t/p/w185/', '/t/p/w300/') WHERE kind = 'thumb' AND url LIKE '%/t/p/w185/%'`,
    );
    run(`UPDATE items SET match_status = 'matched', matched_by = 'series', tmdb_type = 'tv', score = 1
         WHERE kind = 'episode' AND match_status != 'matched'
           AND parent_id IN (SELECT id FROM items WHERE kind = 'series' AND match_status = 'matched')`);
    run(`DELETE FROM tmdb_cache WHERE key = 'tmdb/images/config' OR key LIKE 'tmdb/images/config/%'`);
    // Self-healing: reset any failed analysis files where video_codec is missing
    run(
      `UPDATE media_files SET analysis_status = 'pending', analysis_error = NULL WHERE (analysis_status = 'analysis_failed' OR analysis_status = 'pending') AND video_codec IS NULL`,
    );
  } catch {
    /* non-fatal */
  }

  const app = buildApp();
  // Bind follows the config: loopback unless LAN viewing was explicitly
  // enabled (PRD 5.10). `0.0.0.0` still accepts loopback traffic.
  const hostname = lanEnabled ? "0.0.0.0" : "127.0.0.1";
  const requestedPort = Number(Bun.env.PORT ?? cfg.port);
  // Cleartext is confined to this machine. Other devices use a separate HTTPS listener.
  app.listen({ port: requestedPort, hostname: "127.0.0.1" });
  const port = app.server?.port ?? requestedPort;
  let lanApp: ReturnType<typeof buildApp> | undefined;
  const lanPort = Number(Bun.env.FLUX_LAN_PORT ?? port + 1);
  let stopDiscovery = () => {};
  if (hostname === "0.0.0.0") {
    const certificate = await lanCertificate();
    lanApp = buildApp({ requireAuth: true });
    lanApp.listen({
      port: lanPort,
      hostname,
      tls: { cert: certificate.cert, key: certificate.key },
    });
    stopDiscovery = advertiseServer(lanPort, true);
    console.log(`▸ LAN certificate SHA-256: ${certificate.fingerprint}`);
  }
  const stopPeriodicLibraryScan = startPeriodicLibraryScan();

  // Offline resilience: ensure any previously uncached artwork is downloaded and derived locally
  setTimeout(() => {
    void import("./artwork")
      .then(({ cacheMissingArtwork }) => cacheMissingArtwork())
      .catch(() => {});
  }, 3_000);

  // Titles hydrated before transparent logo support existed fall back to text
  // in the hero. Fill those in quietly once the server is serving requests.
  setTimeout(() => {
    void import("./hydrate")
      .then(({ backfillMissingLogos }) => backfillMissingLogos())
      .catch(() => {});
  }, 5_000);

  // Age ratings were skipped by older hydration passes. Fill a bounded batch
  // at startup so parental controls start working without a manual rescan.
  setTimeout(() => {
    void import("./hydrate")
      .then(({ backfillCertifications }) => backfillCertifications(100))
      .catch(() => {});
  }, 7_000);

  // Movies matched before automatic collections existed can join their TMDB
  // franchise group without waiting for a full rescan.
  setTimeout(() => {
    void import("./hydrate")
      .then(({ backfillCollections }) => backfillCollections(50))
      .catch(() => {});
  }, 9_000);

  // Backfill community skip markers for libraries indexed before the cache
  // existed. Scans and playbacks refresh stale rows from here on.
  if (cfg.skipSegmentsEnabled) {
    setTimeout(() => {
      void import("./skip-segments")
        .then(({ refreshMissingSkipSegments }) => refreshMissingSkipSegments())
        .catch((err) =>
          log.warn("player", "could not refresh skip markers at startup", {
            message: err instanceof Error ? err.message : String(err),
          }),
        );
    }, 8_000);
  }

  // Print the addresses a phone/tablet on the same Wi-Fi can actually open.
  // The server is plain HTTP; `https://` fails before a request reaches it.
  const lanUrls =
    hostname === "0.0.0.0"
      ? Object.values(networkInterfaces())
          .flat()
          .filter(
            (entry) => entry && entry.family === "IPv4" && !entry.internal,
          )
          .map((entry) => `https://${entry!.address}:${lanPort}`)
      : [];
  setLiveBinding({ bind: hostname, port, lanUrls });

  resetInterruptedTrickplay();

  console.log(`▸ Server setup → http://localhost:${port}/setup`);
  console.log(`▸ Client sign in → http://localhost:${port}/connect`);

  for (const url of lanUrls) {
    log.info("server", "LAN playback address", { url });
    console.log(`▸ LAN → ${url}`);
  }

  // Soft shutdown: finish writes, close the workers, close logs (PRD 5.1).
  const shutdown = (signal: string) => {
    log.info("server", `received ${signal}, shutting down`);
    stopDiscovery();
    stopPeriodicLibraryScan();
    app.stop(true);
    lanApp?.stop(true);
    void stopOptimizer()
      .then(() => shutdownTrickplay())
      .then(() => shutdownWorker())
      .then(() => {
        closeLog();
        process.exit(0);
      });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // When run by the Flux Server menu bar app, if the parent exits, terminate backend cleanly
  if (process.env.FLUX_DESKTOP) {
    process.stdin.resume();
    process.stdin.on("end", () => shutdown("parent-disconnect"));
    process.stdin.on("close", () => shutdown("parent-disconnect"));
  }

  // Prepare the library in the background after the first paint of the UI.
  // Interrupted jobs are re-queued, so an unclean exit loses no work.
  setTimeout(() => {
    void startOptimizer().catch((err) =>
      log.warn("optimizer", "could not resume preparation queue", {
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }, 3000);

  // Trigger library scan if any media files are unprobed
  setTimeout(async () => {
    try {
      const { q } = await import("./db");
      const unprobed =
        q<{ c: number }>(
          "SELECT COUNT(*) as c FROM media_files WHERE analysis_status != 'probed' OR video_codec IS NULL",
        ).get()?.c ?? 0;
      if (unprobed > 0 || process.env.FLUX_LOCAL_ONLY) {
        log.info(
          "scanner",
          `found ${unprobed} unprobed media files, triggering background scan`,
        );
        const { startScan } = await import("./scan");
        startScan();
      }
    } catch {}
  }, 1500);

  log.info("server", `Flux v${APP_VERSION} listening`, {
    url: `http://localhost:${port}`,
    bind: hostname,
  });
  console.log(`▸ Flux v${APP_VERSION} → http://localhost:${port}`);
}
