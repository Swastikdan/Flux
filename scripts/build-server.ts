import { mkdir, copyFile, chmod, rm, cp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findFfmpeg } from "./find-ffmpeg";

/// Standalone backend binary with migrations, FFmpeg, and an optional static UI.
/// Data stays outside the artifact in FLUX_DATA_DIR.
const OUT_DIR = "dist/server";

async function buildServer(): Promise<void> {
  const root = process.cwd();
  const outDir = join(root, OUT_DIR);

  console.log("Flux Server (with optional browser UI)");
  console.log("===========================");

  const web = join(root, "dist/web");
  if (!existsSync(join(web, "index.html"))) throw new Error("Missing built browser UI");
  await rm(outDir, { recursive: true, force: true });
  await cp(web, join(outDir, "web"), { recursive: true });
  await cp(join(root, "apps/server/src/migrations"), join(outDir, "migrations"), {
    recursive: true,
    filter: (source) => source.endsWith("/migrations") || source.endsWith(".sql"),
  });
  await copyFile(join(root, "apps/server/dist/flux-server"), join(outDir, "flux-server"));

  console.log("· Bundling FFmpeg");
  // Match the desktop packaging option: use the 4.8 MB minimal build when the
  // caller opts in, otherwise the full node-av binary (broader codec coverage).
  const customFfmpeg = join(root, "dist", "bin", "ffmpeg-custom");
  let ffmpegSource: string | null;
  if (process.env.FLUX_FFMPEG_VARIANT === "custom") {
    if (!existsSync(customFfmpeg)) {
      throw new Error(
        "Custom FFmpeg missing; run `bun run ffmpeg:minimal` before building the server.",
      );
    }
    ffmpegSource = customFfmpeg;
  } else {
    ffmpegSource = await findFfmpeg(root);
  }
  if (!ffmpegSource) {
    throw new Error(
      "FFmpeg binary missing; install the project dependencies before building the server.",
    );
  }
  const ffmpegOut = join(outDir, "ffmpeg");
  await copyFile(ffmpegSource, ffmpegOut);
  await chmod(ffmpegOut, 0o755);

  console.log("");
  console.log("✓ Flux Server built: dist/server");
  console.log("  · Run:            ./dist/server/flux-server");
  console.log("  · Version:        ./dist/server/flux-server --version");
  console.log(
    "  · Data directory: FLUX_DATA_DIR (defaults to the app support folder)",
  );
  console.log(
    "  · Open the server address in a browser, or use --no-ui for API only.",
  );
}

buildServer().catch((error) => {
  console.error(
    `Build failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
