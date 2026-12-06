import { copyFile, chmod, rm, cp } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findFfmpeg } from "@scripts/find-ffmpeg";

/// Standalone Rust backend binary with FFmpeg and the browser UI.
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
  console.log("· Building the Rust server (cargo build --release)");
  const cargo = spawnSync("cargo", ["build", "--release", "--locked", "--manifest-path", join(root, "apps/server/Cargo.toml")], { stdio: "inherit" });
  if (cargo.status !== 0) throw new Error("cargo build failed");
  // Migrations are embedded in the binary.
  await copyFile(join(root, "apps/server/target/release/flux-server"), join(outDir, "flux-server"));
  await chmod(join(outDir, "flux-server"), 0o755);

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
