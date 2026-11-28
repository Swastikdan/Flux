/**
 * Release targets and the files each one is built from:
 * - `macos`: the Rust macOS app (`Flux.app`) in `apps/macos`
 * - `server`: the Bun backend (`apps/server`) with the embedded web UI, as
 *   Linux/macOS archives and the `Flux Server.app` menu bar app
 * - `mobile`: the Android app
 * - `rustServer`: the future Rust backend in `apps/server-rs`
 */
export function buildTargets(files: string[], target = "", fullBuild = false) {
  const flags = { macos: false, server: false, mobile: false, rustServer: false };
  const all = () => {
    flags.macos = flags.server = flags.mobile = true;
  };
  if (target && target !== "all") {
    const key = ({ backend: "server", "rust-server": "rustServer" } as Record<string, string>)[target] ?? target;
    if (!(key in flags)) throw new Error(`Unknown build target: ${target}`);
    flags[key as keyof typeof flags] = true;
  } else if (target === "all" || fullBuild) all();
  else
    for (const file of files) {
      if (
        /^(package\.json|bun\.lock|turbo\.json|tsconfig[^/]*\.json|packages\/tsconfig\/|\.github\/workflows\/(build|release)\.yml|scripts\/build-targets)/.test(
          file,
        )
      )
        all();
      if (
        /^(apps\/mobile\/|packages\/(local-library|api-client|media-text)\/|scripts\/native\/|licenses\/mobile-supplemental\.json)/.test(
          file,
        )
      )
        flags.mobile = true;
      if (
        /^(apps\/web\/|apps\/server\/|apps\/server-macos\/|\.github\/actions\/package-server\/|packages\/(api-client|media-text|server|sqlite|protocol)\/|scripts\/(build-server|package-backend|package-server-macos|publish-release|test-server|find-ffmpeg|generate-pwa-icons|build-minimal-ffmpeg|install-(macos-)?ffmpeg)\.)/.test(
          file,
        )
      )
        flags.server = true;
      if (
        /^(apps\/macos\/|scripts\/(package-player-macos|bundle-libmpv)\.)/.test(
          file,
        )
      )
        flags.macos = true;
      if (file.startsWith("apps/server-rs/")) flags.rustServer = true;
      if (file === "scripts/generate-icon.ts" || file.startsWith("build/")) {
        flags.mobile = true;
        flags.macos = true;
      }
    }
  return flags;
}

if (import.meta.main) {
  const { execFileSync } = await import("node:child_process");
  const before = process.env.BEFORE ?? "";
  const head = process.env.HEAD_SHA ?? "HEAD";
  const target = process.env.BUILD_TARGET ?? "";
  let files: string[] = [];
  let full = false;
  if (!target) {
    if (!before || /^0+$/.test(before)) full = true;
    else
      files = execFileSync("git", ["diff", "--name-only", "-z", before, head], {
        encoding: "utf8",
      })
        .split("\0")
        .filter(Boolean);
  }
  const flags = buildTargets(files, target, full);
  const outputs = Object.entries(flags).map(
    ([key, value]) => `build_${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}=${value}`,
  );
  outputs.push(`any_build=${Object.values(flags).some(Boolean)}`);
  console.log(outputs.join("\n"));
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_OUTPUT, outputs.join("\n") + "\n");
  }
}
