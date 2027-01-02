/**
 * Release targets and the files each one is built from:
 * - `macos`: the NitroUI macOS app (`Flux.app`) in `apps/mobile`
 * - `server`: the Rust backend (`apps/server`) with the embedded web UI, as
 *   Windows/Linux/macOS archives and the `Flux Server.app` menu bar app
 * - `mobile`: the Nitro Android app in `apps/mobile`
 * - `tv`: the Android TV / Fire TV app in `apps/tv`
 *
 * The previous Rust macOS app in `apps/macos` is no longer released; `testsRustMac`
 * picks the changes that still run its tests.
 */
export function macPlaybackSource(file: string) {
  // FluxVideo compiles the mpv bridge and headers from the former Rust player.
  return /^apps\/macos\/(native|include)\//.test(file);
}

export function buildTargets(files: string[], target = "", fullBuild = false) {
  const flags = { macos: false, server: false, mobile: false, tv: false };
  const all = () => {
    flags.macos = flags.server = flags.mobile = flags.tv = true;
  };
  if (target && target !== "all") {
    const key =
      ({ backend: "server", nitro: "mobile" } as Record<string, string>)[target] ?? target;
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
        /^(apps\/web\/|apps\/server\/|apps\/server-macos\/|\.github\/actions\/package-server\/|packages\/(api-client|media-text|server|sqlite|protocol)\/|scripts\/(build-server|package-backend|package-server-macos|precompress-web|publish-release|find-ffmpeg|generate-pwa-icons|build-minimal-ffmpeg|install-(macos-)?ffmpeg)\.)/.test(
          file,
        )
      )
        flags.server = true;
      if (
        /^(\.github\/workflows\/mac-app\.yml|scripts\/(package-nitro-macos|mac-dmg|mac-update|bundle-libmpv|ci\/macos-release)\.)/.test(
          file,
        )
      )
        flags.macos = true;
      if (macPlaybackSource(file)) flags.macos = true;
      if (file.startsWith("apps/tv/")) flags.tv = true;
      if (file.startsWith("packages/api-client/")) flags.macos = flags.mobile = true;
      // The page code and modules are shared. Each platform's own project only releases that platform.
      if (file.startsWith("apps/mobile/ios/")) continue;
      if (file.startsWith("apps/mobile/macos/")) flags.macos = true;
      else if (/^apps\/mobile\/(android|scripts|\.maestro)\//.test(file)) flags.mobile = true;
      else if (file.startsWith("apps/mobile/")) flags.macos = flags.mobile = true;
      if (
        file === "packages/api-client/src/contracts/routes.json" ||
        file.startsWith("packages/media-core/")
      ) {
        flags.macos = true;
        flags.server = true;
        flags.mobile = true;
      }
      if (file === "scripts/generate-icon.ts" || file.startsWith("build/")) {
        flags.macos = true;
      }
    }
  return flags;
}

export function testsRustMac(files: string[]) {
  return files.some((file) =>
    /^(apps\/macos\/|packages\/media-core\/|packages\/api-client\/src\/contracts\/routes\.json|scripts\/ci\/macos-release\.sh|\.github\/workflows\/macos-runner\.yml)/.test(
      file,
    ),
  );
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
