import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { findFfmpeg } from "@scripts/find-ffmpeg";

export type Mode = "hub" | "dev" | "build" | "check" | "test" | "doctor" | "map";

export interface TargetChoice {
  id: string;
  label: string;
  description: string;
  platforms?: NodeJS.Platform[];
  requires?: RequirementKey[];
  aliases?: string[];
  hidden?: boolean;
}

export type RequirementKey =
  | "rootDeps"
  | "mobileDeps"
  | "rust"
  | "ffmpeg"
  | "ffmpegLibx264"
  | "customFfmpeg"
  | "mpv"
  | "swift"
  | "metal"
  | "xcode"
  | "java"
  | "androidSdk"
  | "adbDevice";

export interface CheckStatus {
  ok: boolean;
  detail: string;
  fix?: string;
}

export interface EnvironmentReport {
  platform: NodeJS.Platform;
  arch: string;
  bunVersion: string;
  hasEnvFile: boolean;
  hasLocalEnvFile: boolean;
  tools: {
    hasBrew: boolean;
    hasXcodebuild: boolean;
    hasRustup: boolean;
  };
  checks: Record<RequirementKey, CheckStatus>;
  envOverrides: Record<string, string>;
}

export interface AutoInstallStep {
  key: RequirementKey;
  label: string;
  cmd: string[];
  cwd?: string;
}

export interface RemediationPlan {
  platformError?: string;
  autoInstallable: AutoInstallStep[];
  manualOnly: Array<{ key: RequirementKey; detail: string; instruction: string }>;
}

export interface StepCommand {
  label: string;
  cmd: string[];
  cwd?: string;
  env?: Record<string, string>;
  loadRepoEnv?: boolean;
}

export interface FolderEntry {
  path: string;
  workspace: string;
  role: string;
  interact: string;
}

export const MONOREPO_MAP: FolderEntry[] = [
  {
    path: "apps/server",
    workspace: "@flux/server",
    role: "Standalone Rust backend (axum + SQLite + FFmpeg)",
    interact: "bun run dev server  |  bun run build server",
  },
  {
    path: "apps/web",
    workspace: "@flux/web",
    role: "Browser SPA (React + TanStack Router + Video.js)",
    interact: "bun run dev server (Vite HMR)  |  bun run build web",
  },
  {
    path: "apps/macos",
    workspace: "@flux/macos",
    role: "Previous macOS player (Rust + GPUI + libmpv), being retired",
    interact: "bun run dev macos:rust  |  bun run build macos:rust",
  },
  {
    path: "apps/server-macos",
    workspace: "@flux/server-macos",
    role: "macOS menu bar wrapper (Flux Server.app)",
    interact: "bun run build server:mac",
  },
  {
    path: "apps/mobile",
    workspace: "flux-mobile (standalone)",
    role: "Mac, Android phone and iOS app (NitroUI, standalone bun.lock)",
    interact: "bun run dev macos  |  bun run dev mobile  |  bun run build macos",
  },
  {
    path: "apps/tv",
    workspace: "@flux/tv",
    role: "Android TV / Fire TV app (Kotlin + Compose + Gradle)",
    interact: "bun run dev tv  |  bun run build tv",
  },
  {
    path: "apps/landing",
    workspace: "@flux/landing",
    role: "Downloads site & user guide (Astro + Cloudflare)",
    interact: "bun run dev landing  |  bun run build landing",
  },
  {
    path: "packages/api-client",
    workspace: "@flux/api-client",
    role: "Shared API routes contract, transport & TS types",
    interact: "turbo run typecheck test --filter=@flux/api-client",
  },
  {
    path: "packages/media-core",
    workspace: "@flux/media-core",
    role: "Media identification rules (Rust crate + TypeScript)",
    interact: "turbo run typecheck test --filter=@flux/media-core",
  },
  {
    path: "packages/media-text",
    workspace: "@flux/media-text",
    role: "Web media labels & formatting",
    interact: "turbo run typecheck --filter=@flux/media-text",
  },
  {
    path: "packages/itch-downloads",
    workspace: "@flux/itch-downloads",
    role: "itch.io release lookup & redirect Worker",
    interact: "turbo run test --filter=@flux/itch-downloads",
  },
  {
    path: "packages/tsconfig",
    workspace: "@flux/tsconfig",
    role: "Shared TypeScript presets",
    interact: "Extended by workspace tsconfig.json files",
  },
];

export const DEV_TARGETS: TargetChoice[] = [
  {
    id: "server",
    label: "Flux Server + Web UI",
    description:
      "Run Rust backend (:8765, isolated /tmp/flux-dev) + Vite HMR UI (:5173) for browser dev",
    requires: ["rootDeps", "rust", "ffmpeg"],
    aliases: ["server+web", "web+server", "backend", "fullstack", "default"],
  },
  {
    id: "macos",
    label: "Flux for Mac (NitroUI)",
    description: "Build and open Flux Dev, the NitroUI Mac app, with its dev server (apps/mobile)",
    platforms: ["darwin"],
    requires: ["rootDeps", "mobileDeps", "mpv", "xcode"],
    aliases: ["mac", "player", "nitro:mac"],
  },
  {
    id: "macos:rust",
    label: "Flux for Mac (Rust, retiring)",
    description: "Run the previous Rust GPUI Mac app (apps/macos)",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "mpv", "metal"],
    aliases: ["mac:rust"],
  },
  {
    id: "mobile",
    label: "Flux Android (NitroUI)",
    description: "Start the NitroUI dev server for the Android phone app (apps/mobile)",
    requires: ["mobileDeps"],
    aliases: ["nitro", "android"],
  },
  {
    id: "tv",
    label: "Flux TV (Android TV / Fire TV)",
    description: "Install debug APK & launch the Kotlin/Compose TV app on a connected ADB device",
    requires: ["rootDeps", "java", "androidSdk", "adbDevice"],
  },
  {
    id: "landing",
    label: "Downloads & Guide Site",
    description: "Run the Astro dev server for the public downloads website & docs (apps/landing)",
    requires: ["rootDeps"],
    aliases: ["worker", "site"],
  },
  {
    id: "all",
    label: "All Workspace Dev Servers",
    description:
      "Run Server + Web UI + Landing (+ Mac player on macOS when ready) together in Turborepo",
    requires: ["rootDeps", "rust", "ffmpeg"],
    aliases: ["everything"],
  },
  {
    id: "server:embedded",
    label: "Flux Server (Embedded Web UI)",
    description: "Build apps/web once and serve everything from Rust on :8765 without Vite",
    requires: ["rootDeps", "rust", "ffmpeg"],
    aliases: ["embedded"],
    hidden: true,
  },
  {
    id: "web",
    label: "Web UI only",
    description: "Vite dev server (:5173), proxies /api to an already-running backend",
    requires: ["rootDeps"],
    hidden: true,
  },
];

export const BUILD_TARGETS: TargetChoice[] = [
  {
    id: "server",
    label: "Flux Server Bundle",
    description:
      "Self-contained CLI server folder (dist/server): Rust binary + built Web UI + full FFmpeg",
    requires: ["rootDeps", "rust", "ffmpeg"],
    aliases: ["backend"],
  },
  {
    id: "server:minimal",
    label: "Flux Server Bundle (Minimal FFmpeg)",
    description:
      "Smaller dist/server using ~5 MB LGPL custom FFmpeg (build first with bun run ffmpeg:minimal)",
    requires: ["rootDeps", "rust", "customFfmpeg"],
  },
  {
    id: "web",
    label: "Web UI",
    description: "Standalone precompressed React/Vite browser bundle (dist/web) without the server",
    requires: ["rootDeps"],
  },
  {
    id: "server:mac",
    label: "Flux Server.app + DMG",
    description:
      "macOS menu bar server app & DMG (automatically builds Web UI -> Server -> Swift wrapper)",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "ffmpeg", "swift"],
    aliases: ["server-macos"],
  },
  {
    id: "macos",
    label: "Flux.app + DMG (Stable)",
    description: "Release DMG for the NitroUI Mac app (bundled with libmpv dylibs)",
    platforms: ["darwin"],
    requires: ["rootDeps", "mobileDeps", "mpv", "xcode"],
    aliases: ["mac", "player"],
  },
  {
    id: "macos:rust",
    label: "Flux.app + DMG (Rust, retiring)",
    description: "The previous Rust Mac app, kept for going back",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "mpv", "metal"],
    aliases: ["mac:rust"],
  },
  {
    id: "macos:beta",
    label: "Flux Beta.app + DMG",
    description:
      "Beta test DMG for the Rust Mac player (com.flux.beta, separate app & data folder)",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "mpv", "metal"],
    aliases: ["mac:beta"],
  },
  {
    id: "mac-apps",
    label: "All macOS Apps",
    description: "Package Flux.app, Flux Server CLI bundle, and Flux Server.app menu bar DMG",
    platforms: ["darwin"],
    requires: ["rootDeps", "mobileDeps", "rust", "ffmpeg", "mpv", "swift", "xcode"],
  },
  {
    id: "mobile",
    label: "Flux Android APK",
    description:
      "Android phone release APK (prefix FLUX_ANDROID_TEST_SIGNING=1 for local test builds)",
    requires: ["mobileDeps", "java", "androidSdk"],
    aliases: ["nitro", "android"],
  },
  {
    id: "tv",
    label: "Flux TV APK",
    description:
      "Sideloadable Android TV / Google TV / Fire TV release APK signed with preview.keystore",
    requires: ["rootDeps", "java", "androidSdk"],
  },
  {
    id: "landing",
    label: "Landing & Worker",
    description: "Public Astro downloads website & Cloudflare Worker bundle (apps/landing/dist)",
    requires: ["rootDeps"],
    aliases: ["worker"],
  },
  {
    id: "all",
    label: "Cross-Platform Release Set",
    description:
      "Build the core cross-platform targets together: Landing Worker + Flux Server + Android APK",
    requires: ["rootDeps", "mobileDeps", "rust", "ffmpeg", "java", "androidSdk"],
  },
];

export const CHECK_TARGETS: TargetChoice[] = [
  {
    id: "all",
    label: "Full PR Check (CI Parity)",
    description: "Boundaries, typechecks, package/script/server tests, playback smoke",
    requires: ["rootDeps", "rust", "ffmpegLibx264"],
    aliases: ["ci"],
  },
  {
    id: "quick",
    label: "Quick Check",
    description: "Boundaries, format check, TS/scripts typechecks, package & script tests",
    requires: ["rootDeps"],
    aliases: ["fast"],
  },
  {
    id: "arch",
    label: "Architecture Boundaries",
    description: "Verify one-way workspace deps, @/ aliases, and Rust crate:: imports",
    requires: ["rootDeps"],
  },
  {
    id: "format",
    label: "Formatting Check",
    description: "Biome + rustfmt --check across repo",
    requires: ["rootDeps"],
  },
  {
    id: "typecheck",
    label: "Workspace Typechecks",
    description: "Turborepo typecheck across packages, web, landing, server & scripts",
    requires: ["rootDeps", "rust"],
  },
  {
    id: "server",
    label: "Flux Server Check & Tests",
    description: "cargo check + cargo test --release for @flux/server",
    requires: ["rootDeps", "rust"],
  },
  {
    id: "macos:rust",
    label: "Flux Mac (Rust) Check & Tests",
    description: "cargo check + cargo test --release for @flux/macos",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "mpv", "metal"],
    aliases: ["mac:rust"],
  },
  {
    id: "mobile",
    label: "Flux Mac & Phone Check",
    description: "NitroUI typecheck, unit tests, and Android JS bundle",
    requires: ["mobileDeps"],
    aliases: ["nitro", "android", "macos", "mac"],
  },
  {
    id: "tv",
    label: "Flux TV Check",
    description: "Gradle JVM unit tests, Kotlin compile & lintRelease",
    requires: ["rootDeps", "java", "androidSdk"],
  },
  {
    id: "smoke",
    label: "Playback Smoke Test",
    description: "End-to-end FFmpeg + server scan & byte-range playback verification",
    requires: ["rootDeps", "rust", "ffmpegLibx264"],
    aliases: ["smoke:playback"],
  },
];

export const TEST_TARGETS: TargetChoice[] = [
  {
    id: "all",
    label: "Workspace & Script Tests",
    description: "Run all cross-platform package, script, and server tests via Turborepo",
    requires: ["rootDeps", "rust"],
  },
  {
    id: "packages",
    label: "Shared Package Tests",
    description: "@flux/api-client, @flux/media-core, and @flux/itch-downloads",
    requires: ["rootDeps"],
  },
  {
    id: "scripts",
    label: "Repo & CI Script Tests",
    description: "build-targets, release-plan, and monorepo CLI tests",
    requires: ["rootDeps"],
  },
  {
    id: "server",
    label: "Flux Server Tests",
    description: "Rust unit tests in apps/server",
    requires: ["rootDeps", "rust"],
  },
  {
    id: "macos:rust",
    label: "Flux Mac (Rust) Tests",
    description: "Rust unit tests in apps/macos",
    platforms: ["darwin"],
    requires: ["rootDeps", "rust", "mpv", "metal"],
    aliases: ["mac:rust"],
  },
  {
    id: "mobile",
    label: "Flux Mac & Phone Tests",
    description: "NitroUI unit tests in apps/mobile",
    requires: ["mobileDeps"],
    aliases: ["nitro", "android", "macos", "mac"],
  },
  {
    id: "tv",
    label: "Flux TV Tests",
    description: "Gradle JVM unit tests in apps/tv",
    requires: ["rootDeps", "java", "androidSdk"],
  },
  {
    id: "rust",
    label: "All Rust Tests",
    description: "apps/server, packages/media-core, and apps/macos (on macOS)",
    requires: ["rootDeps", "rust"],
  },
];

const MODE_LIST: Mode[] = ["hub", "dev", "build", "check", "test", "doctor", "map"];

export interface ParsedCli {
  mode: Mode;
  target?: string;
  admin?: boolean;
  embedded: boolean;
  ci: boolean;
  help: boolean;
  passthrough: string[];
}

export function parseCli(argv: string[]): ParsedCli {
  let mode: Mode = "hub";
  const positional: string[] = [];
  let admin: boolean | undefined;
  let embedded = false;
  let ci = false;
  let help = false;
  const passthrough: string[] = [];
  let afterDoubleDash = false;

  for (const arg of argv) {
    if (afterDoubleDash) {
      passthrough.push(arg);
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--admin") {
      admin = true;
      continue;
    }
    if (arg === "--no-admin") {
      admin = false;
      continue;
    }
    if (arg === "--embedded") {
      embedded = true;
      continue;
    }
    if (arg === "--ci") {
      ci = true;
      continue;
    }
    if (arg.startsWith("-")) {
      passthrough.push(arg);
      continue;
    }
    if (positional.length === 0 && MODE_LIST.includes(arg as Mode)) {
      mode = arg as Mode;
      continue;
    }
    if (positional.length === 0 && arg === "info") {
      mode = "map";
      continue;
    }
    positional.push(arg);
  }

  return {
    mode,
    target: positional[0],
    admin,
    embedded,
    ci,
    help,
    passthrough: [...positional.slice(1), ...passthrough],
  };
}

export function resolveTarget(choices: TargetChoice[], raw: string): TargetChoice | undefined {
  const normalized = raw.trim().toLowerCase();
  return choices.find(
    (choice) =>
      choice.id.toLowerCase() === normalized ||
      choice.aliases?.some((alias) => alias.toLowerCase() === normalized),
  );
}

/** Parse key=value pairs from `.env` / `.env.local` without mutating process.env. */
export function parseEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const entries: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    entries[key] = value;
  }
  return entries;
}

export function loadRepoEnv(
  rootDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const envFromFiles = {
    ...parseEnvFile(join(rootDir, ".env")),
    ...parseEnvFile(join(rootDir, ".env.local")),
  };
  const merged: Record<string, string> = { ...envFromFiles };
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function captureFirstLine(
  cmd: string,
  args: string[],
  env?: Record<string, string>,
): string | null {
  try {
    const result = Bun.spawnSync([cmd, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: env ? { ...process.env, ...env } : undefined,
    });
    if (result.exitCode !== 0) return null;
    const out = result.stdout.toString("utf8").trim() || result.stderr.toString("utf8").trim();
    return out.split(/\r?\n/)[0]?.trim() || "";
  } catch {
    return null;
  }
}

function resolveAndroidSdk(env: Record<string, string>, platform: NodeJS.Platform): string | null {
  const candidates = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    platform === "darwin" ? join(homedir(), "Library/Android/sdk") : join(homedir(), "Android/Sdk"),
    platform === "darwin" ? "/opt/homebrew/share/android-commandlinetools" : "",
  ].filter(Boolean);
  return candidates.find((dir) => existsSync(dir)) ?? null;
}

function resolveJavaHome(env: Record<string, string>, platform: NodeJS.Platform): string | null {
  if (env.JAVA_HOME && existsSync(join(env.JAVA_HOME, "bin/java"))) {
    return env.JAVA_HOME;
  }
  if (platform === "darwin") {
    const macJava = captureFirstLine("/usr/libexec/java_home", ["-v", "17"]);
    if (macJava && existsSync(join(macJava, "bin/java"))) return macJava;
    for (const brewJava of [
      "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
      "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
    ]) {
      if (existsSync(join(brewJava, "bin/java"))) return brewJava;
    }
  }
  return null;
}

function resolveJavaBin(env: Record<string, string>, platform: NodeJS.Platform): string | null {
  const home = resolveJavaHome(env, platform);
  if (home) return join(home, "bin/java");
  return Bun.which("java");
}

function resolveMpvLib(env: Record<string, string>): string | null {
  if (env.FLUX_LIBMPV && existsSync(env.FLUX_LIBMPV)) return env.FLUX_LIBMPV;
  for (const candidate of [
    "/opt/homebrew/opt/mpv/lib/libmpv.2.dylib",
    "/usr/local/opt/mpv/lib/libmpv.2.dylib",
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  const brew = Bun.which("brew");
  if (brew) {
    const prefix = captureFirstLine(brew, ["--prefix", "mpv"]);
    if (prefix && existsSync(join(prefix, "lib/libmpv.2.dylib"))) {
      return join(prefix, "lib/libmpv.2.dylib");
    }
  }
  return null;
}

export async function probeEnvironment(
  rootDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<EnvironmentReport> {
  const mergedEnv = loadRepoEnv(rootDir, baseEnv);
  const rootDepsOk =
    existsSync(join(rootDir, "node_modules")) &&
    existsSync(join(rootDir, "node_modules/.bin/turbo"));
  const mobileDepsOk = existsSync(join(rootDir, "apps/mobile/node_modules"));

  const cargoPath = Bun.which("cargo");
  const rustVersion = cargoPath ? captureFirstLine("rustc", ["--version"]) : null;

  const pathFfmpeg = Bun.which("ffmpeg");
  const bundledFfmpeg = await findFfmpeg(rootDir);
  const ffmpegBin = pathFfmpeg ?? bundledFfmpeg;
  let hasLibx264 = false;
  if (ffmpegBin) {
    try {
      const encResult = Bun.spawnSync([ffmpegBin, "-hide_banner", "-encoders"], {
        stdout: "pipe",
        stderr: "ignore",
      });
      hasLibx264 =
        encResult.exitCode === 0 && encResult.stdout.toString("utf8").includes("libx264");
    } catch {
      hasLibx264 = false;
    }
  }
  const customFfmpegPath = join(rootDir, "dist/bin/ffmpeg-custom");

  const mpvPath = platform === "darwin" ? resolveMpvLib(mergedEnv) : null;
  const swiftPath = platform === "darwin" ? Bun.which("swiftc") : null;
  // NitroUI needs all of Xcode. Use the installed one when only the command line tools are selected.
  const xcode = "/Applications/Xcode.app/Contents/Developer";
  const developerDir =
    platform === "darwin" &&
    !baseEnv.DEVELOPER_DIR &&
    existsSync(xcode) &&
    captureFirstLine("xcode-select", ["-p"]) === "/Library/Developer/CommandLineTools"
      ? xcode
      : undefined;
  const xcodeEnv = developerDir ? { DEVELOPER_DIR: developerDir } : undefined;
  const hasXcode =
    platform === "darwin" && captureFirstLine("xcrun", ["--find", "actool"], xcodeEnv) !== null;
  // Swift 6.4 ships with Xcode 27.
  const swiftVersion =
    platform === "darwin"
      ? captureFirstLine("xcrun", ["swift", "--version"], xcodeEnv)?.match(
          /Swift version (\d+\.\d+)/,
        )?.[1]
      : undefined;
  const metalVersion =
    platform === "darwin"
      ? captureFirstLine("xcrun", ["-sdk", "macosx", "metal", "--version"])
      : null;

  const javaHome = resolveJavaHome(mergedEnv, platform);
  const javaBin = resolveJavaBin(mergedEnv, platform);
  const androidSdk = resolveAndroidSdk(mergedEnv, platform);
  const adbPath =
    Bun.which("adb") ??
    (androidSdk && existsSync(join(androidSdk, "platform-tools/adb"))
      ? join(androidSdk, "platform-tools/adb")
      : null);

  let connectedAdbDevices = 0;
  if (adbPath) {
    try {
      const res = Bun.spawnSync([adbPath, "devices"], { stdout: "pipe", stderr: "ignore" });
      if (res.exitCode === 0) {
        connectedAdbDevices = res.stdout
          .toString("utf8")
          .split(/\r?\n/)
          .filter((line) => /\tdevice$/.test(line.trim())).length;
      }
    } catch {
      connectedAdbDevices = 0;
    }
  }

  const envOverrides: Record<string, string> = {};
  // The Rust server searches PATH, but cannot resolve node-av's private binary.
  if (!mergedEnv.FLUX_FFMPEG && !pathFfmpeg && bundledFfmpeg) {
    envOverrides.FLUX_FFMPEG = bundledFfmpeg;
  }
  if (developerDir) envOverrides.DEVELOPER_DIR = developerDir;
  if (androidSdk && !baseEnv.ANDROID_HOME) envOverrides.ANDROID_HOME = androidSdk;
  if (androidSdk && !baseEnv.ANDROID_SDK_ROOT) envOverrides.ANDROID_SDK_ROOT = androidSdk;
  if (javaHome && !baseEnv.JAVA_HOME) envOverrides.JAVA_HOME = javaHome;

  return {
    platform,
    arch: process.arch,
    bunVersion: Bun.version,
    hasEnvFile: existsSync(join(rootDir, ".env")),
    hasLocalEnvFile: existsSync(join(rootDir, ".env.local")),
    tools: {
      hasBrew: platform === "darwin" && Boolean(Bun.which("brew")),
      hasXcodebuild: platform === "darwin" && Boolean(Bun.which("xcodebuild")),
      hasRustup: Boolean(Bun.which("rustup")),
    },
    envOverrides,
    checks: {
      rootDeps: rootDepsOk
        ? { ok: true, detail: "node_modules ready" }
        : { ok: false, detail: "root node_modules missing", fix: "Run `bun install`" },
      mobileDeps: mobileDepsOk
        ? { ok: true, detail: "apps/mobile/node_modules ready" }
        : {
            ok: false,
            detail: "apps/mobile/node_modules missing",
            fix: "Run `(cd apps/mobile && bun install --frozen-lockfile)`",
          },
      rust:
        cargoPath && rustVersion
          ? { ok: true, detail: rustVersion }
          : {
              ok: false,
              detail: "Rust toolchain not found",
              fix: "Install Rust via https://rustup.rs and add ~/.cargo/bin to PATH",
            },
      ffmpeg: ffmpegBin
        ? { ok: true, detail: pathFfmpeg ? `PATH (${pathFfmpeg})` : `bundled (${bundledFfmpeg})` }
        : {
            ok: false,
            detail: "FFmpeg not found on PATH or in node-av",
            fix: "Run `bun install` or install ffmpeg via Homebrew/apt",
          },
      ffmpegLibx264: hasLibx264
        ? { ok: true, detail: `libx264 available (${ffmpegBin})` }
        : {
            ok: false,
            detail: ffmpegBin ? "ffmpeg missing libx264 encoder" : "ffmpeg not found",
            fix: "Install FFmpeg with libx264 on PATH (e.g. `brew install ffmpeg`)",
          },
      customFfmpeg: existsSync(customFfmpegPath)
        ? { ok: true, detail: customFfmpegPath }
        : {
            ok: false,
            detail: "dist/bin/ffmpeg-custom missing",
            fix: "Run `bun run ffmpeg:minimal` first",
          },
      mpv:
        platform !== "darwin"
          ? { ok: false, detail: "macOS only", fix: "Switch to a macOS host for apps/macos" }
          : mpvPath
            ? { ok: true, detail: mpvPath }
            : {
                ok: false,
                detail: "libmpv.2.dylib not found",
                fix: "Run `brew install mpv` or set FLUX_LIBMPV",
              },
      swift:
        platform !== "darwin"
          ? { ok: false, detail: "macOS only", fix: "Switch to a macOS host for apps/server-macos" }
          : swiftPath
            ? { ok: true, detail: swiftPath }
            : {
                ok: false,
                detail: "swiftc not found",
                fix: "Install Xcode / Command Line Tools (`xcode-select --install`)",
              },
      xcode:
        platform !== "darwin"
          ? { ok: false, detail: "macOS only", fix: "Switch to a macOS host for apps/mobile/macos" }
          : hasXcode && swiftVersion && Number(swiftVersion) >= 6.4
            ? { ok: true, detail: `Swift ${swiftVersion}` }
            : {
                ok: false,
                detail: hasXcode
                  ? `Xcode 27 required, found Swift ${swiftVersion}`
                  : "Xcode not found",
                fix: "Install Xcode 27, then run `sudo xcode-select -s /Applications/Xcode.app`",
              },
      metal:
        platform !== "darwin"
          ? { ok: false, detail: "macOS only", fix: "Switch to a macOS host for apps/macos" }
          : metalVersion !== null
            ? { ok: true, detail: metalVersion || "Metal toolchain ready" }
            : {
                ok: false,
                detail: "Metal toolchain unavailable",
                fix: "Run `xcodebuild -downloadComponent metalToolchain`",
              },
      java: javaBin
        ? { ok: true, detail: javaBin }
        : {
            ok: false,
            detail: "JDK 17 not found",
            fix: "Install OpenJDK 17 and set JAVA_HOME",
          },
      androidSdk: androidSdk
        ? { ok: true, detail: androidSdk }
        : {
            ok: false,
            detail: "Android SDK not found",
            fix: "Install Android SDK and set ANDROID_HOME",
          },
      adbDevice:
        connectedAdbDevices > 0
          ? { ok: true, detail: `${connectedAdbDevices} ADB device(s) connected` }
          : {
              ok: false,
              detail: adbPath ? "No ADB device/emulator connected" : "adb not found",
              fix: "Connect a TV/device over ADB (`adb connect <ip>:5555`) or start an emulator",
            },
    },
  };
}

export function validateTarget(
  target: TargetChoice,
  env: EnvironmentReport,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (target.platforms && !target.platforms.includes(env.platform)) {
    errors.push(
      `Target "${target.id}" requires ${target.platforms.join("/")} (current OS: ${env.platform}).`,
    );
  }
  for (const req of target.requires ?? []) {
    const status = env.checks[req];
    if (!status.ok) {
      errors.push(`${status.detail}${status.fix ? ` -> ${status.fix}` : ""}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function planRemediation(target: TargetChoice, env: EnvironmentReport): RemediationPlan {
  if (target.platforms && !target.platforms.includes(env.platform)) {
    return {
      platformError: `Target "${target.id}" requires ${target.platforms.join("/")} (current OS: ${env.platform}).`,
      autoInstallable: [],
      manualOnly: [],
    };
  }

  const autoInstallable: AutoInstallStep[] = [];
  const manualOnly: RemediationPlan["manualOnly"] = [];
  const seenCommands = new Set<string>();
  const addAuto = (step: AutoInstallStep) => {
    const sig = `${step.cwd ?? ""}:${step.cmd.join(" ")}`;
    if (!seenCommands.has(sig)) {
      seenCommands.add(sig);
      autoInstallable.push(step);
    }
  };
  const rootWillExist = env.checks.rootDeps.ok || (target.requires ?? []).includes("rootDeps");

  for (const req of target.requires ?? []) {
    const status = env.checks[req];
    if (status.ok) continue;

    switch (req) {
      case "rootDeps":
        addAuto({
          key: req,
          label: "Install root workspace dependencies",
          cmd: ["bun", "install"],
        });
        break;
      case "mobileDeps":
        addAuto({
          key: req,
          label: "Install standalone NitroUI dependencies (apps/mobile)",
          cmd: ["bun", "install", "--frozen-lockfile"],
          cwd: "apps/mobile",
        });
        break;
      case "ffmpeg":
        if (rootWillExist) {
          addAuto({
            key: req,
            label: "Download bundled FFmpeg runtime",
            cmd: ["node", "scripts/install-ffmpeg.mjs"],
          });
        } else if (env.tools.hasBrew) {
          addAuto({
            key: req,
            label: "Install FFmpeg via Homebrew",
            cmd: ["brew", "install", "ffmpeg"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction: status.fix ?? "Install FFmpeg and put it on PATH.",
          });
        }
        break;
      case "ffmpegLibx264":
        if (env.tools.hasBrew) {
          addAuto({
            key: req,
            label: "Install FFmpeg with libx264 via Homebrew",
            cmd: ["brew", "install", "ffmpeg"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction: status.fix ?? "Install FFmpeg with libx264 on PATH.",
          });
        }
        break;
      case "customFfmpeg":
        if (env.platform === "darwin" && env.arch === "arm64") {
          addAuto({
            key: req,
            label: "Build minimal custom FFmpeg (dist/bin/ffmpeg-custom)",
            cmd: ["bash", "scripts/build-minimal-ffmpeg.sh"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction: "Minimal FFmpeg build script targets macOS arm64.",
          });
        }
        break;
      case "mpv":
        if (env.tools.hasBrew) {
          addAuto({
            key: req,
            label: "Install libmpv via Homebrew",
            cmd: ["brew", "install", "mpv"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction:
              "Install Homebrew (https://brew.sh), then run `brew install mpv` or set FLUX_LIBMPV.",
          });
        }
        break;
      case "metal":
        if (env.tools.hasXcodebuild) {
          addAuto({
            key: req,
            label: "Download Xcode Metal toolchain",
            cmd: ["xcodebuild", "-downloadComponent", "metalToolchain"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction: "Install Xcode, then run `xcodebuild -downloadComponent metalToolchain`.",
          });
        }
        break;
      case "rust":
        if (env.tools.hasRustup) {
          addAuto({
            key: req,
            label: "Install Rust toolchain via rustup",
            cmd: ["rustup", "toolchain", "install", "stable"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction:
              status.fix ?? "Install Rust via https://rustup.rs and add ~/.cargo/bin to PATH.",
          });
        }
        break;
      case "java":
        if (env.tools.hasBrew) {
          addAuto({
            key: req,
            label: "Install OpenJDK 17 via Homebrew",
            cmd: ["brew", "install", "openjdk@17"],
          });
        } else {
          manualOnly.push({
            key: req,
            detail: status.detail,
            instruction: "Install JDK 17 and set JAVA_HOME (or add JAVA_HOME=... to .env.local).",
          });
        }
        break;
      case "swift":
      case "xcode":
      case "androidSdk":
      case "adbDevice":
        manualOnly.push({
          key: req,
          detail: status.detail,
          instruction: status.fix ?? `Configure ${req} manually.`,
        });
        break;
    }
  }

  return { autoInstallable, manualOnly };
}

export function buildPlan(
  mode: "dev" | "build" | "check" | "test",
  targetId: string,
  options: {
    admin?: boolean;
    embedded?: boolean;
    passthrough?: string[];
    platform?: NodeJS.Platform;
    includeMacosDev?: boolean;
  } = {},
): StepCommand[] {
  const extra = options.passthrough ?? [];
  const platform = options.platform ?? process.platform;
  const crossPlatformTurboExcludes = [
    "--filter=!@flux/macos",
    "--filter=!@flux/server-macos",
    "--filter=!@flux/tv",
  ];

  if (mode === "dev") {
    switch (targetId) {
      case "all": {
        const includeMac = options.includeMacosDev ?? platform === "darwin";
        const filters = [
          "--filter=@flux/server",
          "--filter=@flux/web",
          "--filter=@flux/landing",
          ...(includeMac ? ["--filter=//"] : []),
        ];
        return [
          {
            label: `Starting all workspace dev servers${includeMac ? " (including Flux for Mac)" : ""} via Turborepo`,
            cmd: ["turbo", "run", "dev", ...(includeMac ? ["dev:mac"] : []), ...filters, ...extra],
            loadRepoEnv: true,
            env: options.admin ? { FLUX_DEV_ADMIN: "1" } : undefined,
          },
        ];
      }
      case "server":
        if (options.embedded) {
          return buildPlan("dev", "server:embedded", options);
        }
        return [
          {
            label: "Starting Flux Server + Web UI via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/server", "--filter=@flux/web", ...extra],
            loadRepoEnv: true,
            env: options.admin ? { FLUX_DEV_ADMIN: "1" } : undefined,
          },
        ];
      case "server:embedded":
        return [
          {
            label: "Building Web UI via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/web"],
            loadRepoEnv: true,
          },
          {
            label: "Starting Flux Server via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/server", ...extra],
            loadRepoEnv: true,
            env: options.admin ? { FLUX_DEV_ADMIN: "1" } : undefined,
          },
        ];
      case "web":
        return [
          {
            label: "Starting Web UI via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/web", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "macos":
        return [
          {
            label: "Starting Flux Dev for Mac",
            cmd: ["bun", "run", "dev:mac", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "macos:rust":
        return [
          {
            label: "Starting the Rust Mac app via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/macos", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "mobile":
        return [
          {
            label: "Starting NitroUI mobile dev server",
            cmd: ["bun", "run", "start", ...extra],
            cwd: "apps/mobile",
            loadRepoEnv: true,
          },
        ];
      case "tv":
        return [
          {
            label: "Installing & launching Flux TV via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/tv", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "landing":
        return [
          {
            label: "Starting Astro downloads site via Turborepo",
            cmd: ["turbo", "run", "dev", "--filter=@flux/landing", ...extra],
            loadRepoEnv: true,
          },
        ];
    }
  }

  if (mode === "build") {
    switch (targetId) {
      case "server":
        return [
          {
            label: "Building Web UI + Flux Server bundle via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/server", ...extra],
          },
        ];
      case "server:minimal":
        return [
          {
            label: "Building Flux Server bundle (minimal FFmpeg) via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/server", ...extra],
            env: { FLUX_FFMPEG_VARIANT: "custom" },
          },
        ];
      case "web":
        return [
          {
            label: "Building Web UI via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/web", ...extra],
          },
        ];
      case "server:mac":
        return [
          {
            label: "Building Flux Server + Flux Server.app via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/server-macos", ...extra],
          },
        ];
      case "macos":
        return [{ label: "Packaging Flux.app", cmd: ["bun", "run", "build:mac", ...extra] }];
      case "macos:rust":
        return [
          {
            label: "Packaging the Rust Flux.app via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/macos", ...extra],
          },
        ];
      case "macos:beta":
        return [
          {
            label: "Packaging Flux Beta.app via Turborepo",
            cmd: ["turbo", "run", "build:beta", "--filter=@flux/macos", ...extra],
          },
        ];
      case "mac-apps":
        return [
          {
            label: "Packaging Flux Server + Flux Server.app via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/server-macos", ...extra],
          },
          { label: "Packaging Flux.app", cmd: ["bun", "run", "build:mac"] },
        ];
      case "mobile":
        return [
          {
            label: "Building Flux Android APK",
            cmd: ["bun", "run", "build:android", ...extra],
            cwd: "apps/mobile",
            loadRepoEnv: true,
          },
        ];
      case "tv":
        return [
          {
            label: "Building Flux TV APK via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/tv", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "landing":
        return [
          {
            label: "Building Astro downloads site & Worker via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/landing", ...extra],
          },
        ];
      case "all":
        return [
          {
            label: "Building Landing + Flux Server via Turborepo",
            cmd: ["turbo", "run", "build", "--filter=@flux/landing", "--filter=@flux/server"],
          },
          {
            label: "Building Flux Android APK",
            cmd: ["bun", "run", "build:android"],
            cwd: "apps/mobile",
            loadRepoEnv: true,
          },
        ];
    }
  }

  if (mode === "check") {
    switch (targetId) {
      case "all":
        return [
          {
            label: "Checking architecture boundaries, types, and workspace tests via Turborepo",
            cmd: [
              "turbo",
              "run",
              "arch:check",
              "typecheck",
              "typecheck:scripts",
              "test",
              "test:scripts",
              "--filter=!@flux/server",
              ...crossPlatformTurboExcludes,
            ],
          },
          {
            // The tests and the smoke build compile every target, so a
            // separate `cargo check` would only repeat that work.
            label: "Running Flux Server tests",
            cmd: ["cargo", "test", "--release"],
            cwd: "apps/server",
          },
          {
            label: "Running end-to-end playback smoke test",
            cmd: ["bun", "--no-env-file", "scripts/smoke-playback.ts"],
          },
        ];
      case "quick":
        return [
          {
            label: "Running boundaries, format check, JS/TS typechecks, and package/script tests",
            cmd: [
              "turbo",
              "run",
              "arch:check",
              "format:check",
              "typecheck",
              "typecheck:scripts",
              "test",
              "test:scripts",
              "--filter=!@flux/server",
              ...crossPlatformTurboExcludes,
            ],
          },
        ];
      case "arch":
        return [
          {
            label: "Checking workspace boundaries",
            cmd: ["bun", "scripts/architecture-check.ts", ...extra],
          },
        ];
      case "format":
        return [{ label: "Checking Biome & Rust formatting", cmd: ["bun", "run", "format:check"] }];
      case "typecheck":
        return [
          {
            label: "Typechecking cross-platform workspaces & scripts via Turborepo",
            cmd: [
              "turbo",
              "run",
              "typecheck",
              "typecheck:scripts",
              ...crossPlatformTurboExcludes,
              ...extra,
            ],
          },
        ];
      case "server":
        return [
          {
            label: "Checking & testing @flux/server via Turborepo",
            cmd: ["turbo", "run", "typecheck", "test", "--filter=@flux/server", ...extra],
          },
        ];
      case "macos:rust":
        return [
          {
            label: "Checking & testing @flux/macos via Turborepo",
            cmd: ["turbo", "run", "typecheck", "test", "--filter=@flux/macos", ...extra],
          },
        ];
      case "mobile":
        return [
          {
            label: "Typechecking, testing, and bundling apps/mobile",
            cmd: ["bun", "run", "build:check:mobile"],
          },
        ];
      case "tv":
        return [
          {
            label: "Compiling, linting, and testing @flux/tv via Turborepo",
            cmd: ["turbo", "run", "typecheck", "test", "--filter=@flux/tv", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "smoke":
        return [
          {
            label: "Running end-to-end playback smoke test",
            cmd: ["bun", "--no-env-file", "scripts/smoke-playback.ts", ...extra],
          },
        ];
    }
  }

  if (mode === "test") {
    switch (targetId) {
      case "all":
        return [
          {
            label: "Running cross-platform workspace & script tests via Turborepo",
            cmd: ["turbo", "run", "test", "test:scripts", ...crossPlatformTurboExcludes, ...extra],
          },
        ];
      case "packages":
        return [
          {
            label: "Running shared package tests via Turborepo",
            cmd: ["turbo", "run", "test", "--filter=./packages/*", ...extra],
          },
        ];
      case "scripts":
        return [
          {
            label: "Running repository & CI script tests",
            cmd: ["bun", "run", "test:scripts", ...extra],
          },
        ];
      case "server":
        return [
          {
            label: "Running @flux/server tests via Turborepo",
            cmd: ["turbo", "run", "test", "--filter=@flux/server", ...extra],
          },
        ];
      case "macos:rust":
        return [
          {
            label: "Running @flux/macos tests via Turborepo",
            cmd: ["turbo", "run", "test", "--filter=@flux/macos", ...extra],
          },
        ];
      case "mobile":
        return [
          {
            label: "Running NitroUI mobile tests",
            cmd: ["bun", "test", "--isolate", "tests", ...extra],
            cwd: "apps/mobile",
          },
        ];
      case "tv":
        return [
          {
            label: "Running Flux TV unit tests via Turborepo",
            cmd: ["turbo", "run", "test", "--filter=@flux/tv", ...extra],
            loadRepoEnv: true,
          },
        ];
      case "rust":
        return [
          {
            label:
              "Running Rust tests for server, media-core" +
              (platform === "darwin" ? ", and macos" : ""),
            cmd: [
              "turbo",
              "run",
              "test",
              "--filter=@flux/server",
              ...(platform === "darwin" ? ["--filter=@flux/macos"] : []),
            ],
          },
          {
            label: "Running cargo test in packages/media-core",
            cmd: ["cargo", "test", "--release"],
            cwd: "packages/media-core",
          },
        ];
    }
  }

  throw new Error(`Unknown ${mode} target: ${targetId}`);
}

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = {
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  inverse: (s: string) => (useColor ? `\x1b[7m${s}\x1b[0m` : s),
};

export type TuiKey =
  | { type: "up" }
  | { type: "down" }
  | { type: "left" }
  | { type: "right" }
  | { type: "enter" }
  | { type: "back" }
  | { type: "quit" }
  | { type: "ctrl-c" }
  | { type: "digit"; value: number }
  | { type: "other" };

export function parseTuiKey(chunk: Buffer | string): TuiKey {
  const s = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  if (s === "\x03") return { type: "ctrl-c" };
  if (s === "\r" || s === "\n") return { type: "enter" };
  if (s === "\x1b[A" || s === "k" || s === "K") return { type: "up" };
  if (s === "\x1b[B" || s === "j" || s === "J") return { type: "down" };
  if (s === "\x1b[C") return { type: "right" };
  if (s === "\x1b[D" || s === "\x1b" || s === "\x7f" || s === "b" || s === "B") {
    return { type: "back" };
  }
  if (s === "q" || s === "Q") return { type: "quit" };
  if (/^[1-9]$/.test(s)) return { type: "digit", value: Number(s) };
  return { type: "other" };
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function clipLine(s: string, maxCols: number): string {
  if (maxCols <= 4 || stripAnsi(s).length <= maxCols) return s;
  let visible = 0;
  let out = "";
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\x1b") {
      const end = s.indexOf("m", i);
      if (end !== -1) {
        out += s.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (visible >= maxCols - 1) {
      out += "…\x1b[0m";
      break;
    }
    out += s[i];
    visible++;
    i++;
  }
  return out;
}

class TuiSession {
  private active = false;
  private onResize?: () => void;

  enter(): void {
    if (this.active) return;
    this.active = true;
    process.stdout.write("\x1b[?1049h\x1b[?25l");
    if (typeof process.stdin.setRawMode === "function") {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    if (this.onResize) {
      process.stdout.off("resize", this.onResize);
      this.onResize = undefined;
    }
    if (typeof process.stdin.setRawMode === "function") {
      process.stdin.setRawMode(false);
    }
    process.stdin.pause();
    process.stdout.write("\x1b[?25h\x1b[?1049l");
  }

  render(lines: string[]): void {
    const cols = Math.max(40, process.stdout.columns || 100);
    const frame = lines.map((line) => clipLine(line, cols)).join("\n");
    process.stdout.write(`\x1b[H\x1b[2J${frame}`);
  }

  setResizeHandler(handler: () => void): void {
    if (this.onResize) process.stdout.off("resize", this.onResize);
    this.onResize = handler;
    process.stdout.on("resize", handler);
  }

  readKey(): Promise<TuiKey> {
    return new Promise((resolveKey) => {
      const onData = (chunk: Buffer) => {
        process.stdin.off("data", onData);
        resolveKey(parseTuiKey(chunk));
      };
      process.stdin.on("data", onData);
    });
  }
}

interface TuiSelectItem<T> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
  badgeTone?: "green" | "yellow" | "dim" | "cyan";
}

type TuiSelectResult<T> =
  | { kind: "select"; value: T; index: number }
  | { kind: "back" }
  | { kind: "quit" };

function formatDoctorLines(env: EnvironmentReport): string[] {
  const lines: string[] = [
    `${paint.bold("Flux Monorepo Environment")} ${paint.dim(`(${env.platform}/${env.arch}, Bun ${env.bunVersion})`)}`,
    `  ${env.hasEnvFile ? paint.green("✓") : paint.yellow("·")} .env${env.hasLocalEnvFile ? " + .env.local" : ""}`,
  ];
  const groups: Array<{ title: string; keys: RequirementKey[] }> = [
    { title: "Core & Web", keys: ["rootDeps", "ffmpeg", "ffmpegLibx264"] },
    { title: "Rust & macOS", keys: ["rust", "mpv", "swift", "xcode", "metal"] },
    { title: "Mobile & TV", keys: ["mobileDeps", "java", "androidSdk", "adbDevice"] },
  ];
  for (const group of groups) {
    lines.push("");
    lines.push(paint.bold(group.title));
    for (const key of group.keys) {
      const check = env.checks[key];
      const icon = check.ok ? paint.green("✓") : paint.yellow("✗");
      lines.push(`  ${icon} ${key.padEnd(14)} ${check.detail}`);
      if (!check.ok && check.fix) {
        lines.push(`    ${paint.dim(check.fix)}`);
      }
    }
  }
  return lines;
}

function formatMapLines(): string[] {
  const lines: string[] = [
    paint.bold("Flux Monorepo Map"),
    paint.dim(
      "Run `bun run flux`, `bun run dev`, `bun run build`, `bun run check`, or `bun run test`.",
    ),
    "",
  ];
  for (const entry of MONOREPO_MAP) {
    lines.push(`${paint.cyan(entry.path.padEnd(23))} ${paint.bold(entry.workspace)}`);
    lines.push(`  ${entry.role}`);
    lines.push(`  ${paint.dim(entry.interact)}`);
  }
  return lines;
}

function printDoctor(env: EnvironmentReport): void {
  console.log("");
  console.log(formatDoctorLines(env).join("\n"));
  console.log("");
}

function printMap(): void {
  console.log("");
  console.log(formatMapLines().join("\n"));
  console.log("");
}

function printHelp(): void {
  console.log(`
Flux Monorepo Runner

Usage:
  bun run flux                     Interactive monorepo hub
  bun run doctor                   Check environment prerequisites for all apps
  bun run flux map                 Show all apps/packages and how to interact with them

  bun run dev [target] [--admin|--no-admin]   Check environment and start a dev server
  bun run build [target]           Check environment and build an app or bundle
  bun run check [target] [--ci]    Run architecture, typecheck, test, or smoke checks
  bun run test [target]            Run unit tests for a workspace or group

Examples:
  bun run dev                      Ask which dev server to run (TTY) or run Flux Server + Web UI
  bun run dev -- server --admin    Flux Server (/tmp/flux-dev, dev-admin) + Vite Web UI
  bun run dev -- server --no-admin Flux Server + Vite Web UI with normal /setup login flow
  bun run dev -- macos             Build and open Flux Dev, the NitroUI Mac app
  bun run dev -- all               Run Flux Server + Web UI + Landing (+ Flux for Mac on macOS)
  bun run build -- server:mac      Build web -> server -> Flux Server.app via Turborepo
  bun run check -- quick           Fast check without Rust release tests or playback smoke
  bun run turbo run typecheck --filter=@flux/web
`);
}

type ActionMode = "dev" | "build" | "check" | "test";

async function tuiSelect<T>(
  tui: TuiSession,
  opts: {
    title: string;
    breadcrumb: string;
    env: EnvironmentReport;
    items: TuiSelectItem<T>[];
    allowBack: boolean;
    initialIndex?: number;
    preamble?: string[];
  },
): Promise<TuiSelectResult<T>> {
  const BACK_TOKEN = Symbol("back");
  const allItems: Array<TuiSelectItem<T | typeof BACK_TOKEN>> = opts.allowBack
    ? [
        ...opts.items,
        {
          value: BACK_TOKEN,
          label: "← Back",
          description: "Return to the previous screen",
          badgeTone: "dim",
        },
      ]
    : opts.items;

  let cursor = Math.min(Math.max(0, opts.initialIndex ?? 0), Math.max(0, allItems.length - 1));
  let scrollOffset = 0;

  const paintBadge = (badge: string, tone?: TuiSelectItem<unknown>["badgeTone"]) => {
    if (tone === "green") return paint.green(`[${badge}]`);
    if (tone === "yellow") return paint.yellow(`[${badge}]`);
    if (tone === "cyan") return paint.cyan(`[${badge}]`);
    return paint.dim(`[${badge}]`);
  };

  const draw = () => {
    const rows = Math.max(16, process.stdout.rows || 28);
    const cols = Math.max(50, process.stdout.columns || 100);
    const rule = paint.dim("─".repeat(Math.min(cols - 2, 76)));
    const header: string[] = [
      `${paint.bold(paint.cyan("FLUX MONOREPO"))}  ${paint.dim(`${opts.env.platform}/${opts.env.arch} · Bun ${opts.env.bunVersion}`)}`,
      `${paint.dim(opts.breadcrumb)}  ${paint.bold(opts.title)}`,
      rule,
      ...(opts.preamble ?? []),
    ];
    if (opts.preamble?.length) header.push("");

    const footerLines = 2;
    const itemHeight = 2;
    const bodyRows = Math.max(4, rows - header.length - footerLines - 1);
    const maxVisible = Math.max(1, Math.floor(bodyRows / itemHeight));
    if (cursor < scrollOffset) scrollOffset = cursor;
    if (cursor >= scrollOffset + maxVisible) scrollOffset = cursor - maxVisible + 1;

    const visibleSlice = allItems.slice(scrollOffset, scrollOffset + maxVisible);
    const body: string[] = [];
    visibleSlice.forEach((item, idx) => {
      const realIdx = scrollOffset + idx;
      const selected = realIdx === cursor;
      const pointer = selected ? paint.cyan("❯") : " ";
      const num = item.value === BACK_TOKEN ? "b" : String(realIdx + 1);
      const keyTag = paint.dim(`[${num}]`);
      const label = selected ? paint.bold(paint.cyan(item.label)) : paint.bold(item.label);
      const badge = item.badge ? `  ${paintBadge(item.badge, item.badgeTone)}` : "";
      body.push(`${pointer} ${keyTag} ${label}${badge}`);
      if (item.description) {
        body.push(`      ${selected ? item.description : paint.dim(item.description)}`);
      }
    });

    while (header.length + body.length < rows - footerLines) body.push("");
    const navHint = opts.allowBack
      ? "↑/↓ move · Enter/→ select · 1-9 quick · ←/b/Esc back · q quit"
      : "↑/↓ move · Enter/→ select · 1-9 quick · q quit";
    const scrollInfo =
      allItems.length > maxVisible
        ? ` (${scrollOffset + 1}-${Math.min(allItems.length, scrollOffset + maxVisible)}/${allItems.length})`
        : "";
    body.push(rule);
    body.push(paint.dim(`${navHint}${scrollInfo}`));

    tui.render([...header, ...body]);
  };

  tui.enter();
  tui.setResizeHandler(draw);
  draw();

  while (true) {
    const key = await tui.readKey();
    if (key.type === "ctrl-c" || key.type === "quit") {
      return { kind: "quit" };
    }
    if (key.type === "back") {
      if (opts.allowBack) return { kind: "back" };
      if (key.type === "back" && allItems.length > 0) continue;
    }
    if (key.type === "up") {
      cursor = (cursor - 1 + allItems.length) % allItems.length;
      draw();
      continue;
    }
    if (key.type === "down") {
      cursor = (cursor + 1) % allItems.length;
      draw();
      continue;
    }
    if (key.type === "digit") {
      const idx = key.value - 1;
      if (idx >= 0 && idx < opts.items.length) {
        return { kind: "select", value: opts.items[idx]!.value, index: idx };
      }
      continue;
    }
    if (key.type === "enter" || key.type === "right") {
      const picked = allItems[cursor];
      if (!picked) continue;
      if (picked.value === BACK_TOKEN) return { kind: "back" };
      return { kind: "select", value: picked.value as T, index: cursor };
    }
  }
}

async function tuiInfo(
  tui: TuiSession,
  opts: { title: string; breadcrumb: string; env: EnvironmentReport; lines: string[] },
): Promise<"back" | "quit"> {
  let scroll = 0;

  const draw = () => {
    const rows = Math.max(16, process.stdout.rows || 28);
    const cols = Math.max(50, process.stdout.columns || 100);
    const rule = paint.dim("─".repeat(Math.min(cols - 2, 76)));
    const header = [
      `${paint.bold(paint.cyan("FLUX MONOREPO"))}  ${paint.dim(`${opts.env.platform}/${opts.env.arch} · Bun ${opts.env.bunVersion}`)}`,
      `${paint.dim(opts.breadcrumb)}  ${paint.bold(opts.title)}`,
      rule,
    ];
    const footerLines = 2;
    const bodyHeight = Math.max(4, rows - header.length - footerLines - 1);
    const maxScroll = Math.max(0, opts.lines.length - bodyHeight);
    scroll = Math.min(scroll, maxScroll);
    const slice = opts.lines.slice(scroll, scroll + bodyHeight);
    while (header.length + slice.length < rows - footerLines) slice.push("");
    slice.push(rule);
    slice.push(paint.dim("↑/↓ scroll · Enter/←/b/Esc back · q quit"));
    tui.render([...header, ...slice]);
  };

  tui.enter();
  tui.setResizeHandler(draw);
  draw();

  while (true) {
    const key = await tui.readKey();
    if (key.type === "ctrl-c" || key.type === "quit") return "quit";
    if (key.type === "back" || key.type === "enter") return "back";
    if (key.type === "up") {
      scroll = Math.max(0, scroll - 1);
      draw();
    } else if (key.type === "down") {
      scroll += 1;
      draw();
    }
  }
}

function resolveExecutable(cmd: string[], rootDir: string): string[] {
  if (cmd[0] === "turbo") {
    const localTurbo = join(rootDir, "node_modules/.bin/turbo");
    return [existsSync(localTurbo) ? localTurbo : "turbo", ...cmd.slice(1)];
  }
  return cmd;
}

function executeSteps(steps: StepCommand[], rootDir: string, envReport: EnvironmentReport): number {
  const repoEnv = loadRepoEnv(rootDir, process.env);
  for (const step of steps) {
    console.log("");
    console.log(`${paint.cyan("▸")} ${paint.bold(step.label)}`);
    console.log(`  ${paint.dim(`$ ${step.cmd.join(" ")}`)}`);
    const resolvedCmd = resolveExecutable(step.cmd, rootDir);
    const childEnv: Record<string, string | undefined> = {
      ...(step.loadRepoEnv ? repoEnv : process.env),
      ...envReport.envOverrides,
      ...step.env,
    };
    const result = Bun.spawnSync(resolvedCmd, {
      cwd: step.cwd ? join(rootDir, step.cwd) : rootDir,
      stdio: ["inherit", "inherit", "inherit"],
      env: childEnv as Record<string, string>,
    });
    if (result.exitCode !== 0) {
      return result.exitCode ?? 1;
    }
  }
  return 0;
}

function printRemediationText(targetId: string, plan: RemediationPlan): void {
  if (plan.platformError) {
    console.error("");
    console.error(paint.red(plan.platformError));
    return;
  }
  console.error("");
  console.error(paint.yellow(`Missing prerequisites for "${targetId}":`));
  if (plan.autoInstallable.length > 0) {
    console.error("");
    console.error(paint.bold("Can install automatically:"));
    for (const step of plan.autoInstallable) {
      const location = step.cwd ? ` (in ${step.cwd})` : "";
      console.error(`  • ${step.label}: ${paint.dim(`${step.cmd.join(" ")}${location}`)}`);
    }
  }
  if (plan.manualOnly.length > 0) {
    console.error("");
    console.error(paint.yellow("Manual setup or configuration required:"));
    for (const item of plan.manualOnly) {
      console.error(`  ✗ ${item.detail}`);
      console.error(`    ${paint.dim(item.instruction)}`);
    }
  }
}

type InteractiveScreen =
  | { kind: "hub"; cursor?: number }
  | { kind: "target"; mode: ActionMode; cursor?: number }
  | { kind: "admin"; mode: "dev"; target: TargetChoice; cursor?: number }
  | { kind: "prereq"; mode: ActionMode; target: TargetChoice; devAdmin: boolean }
  | { kind: "doctor" }
  | { kind: "map" };

const CATALOGS: Record<ActionMode, TargetChoice[]> = {
  dev: DEV_TARGETS,
  build: BUILD_TARGETS,
  check: CHECK_TARGETS,
  test: TEST_TARGETS,
};

const DEFAULTS: Record<ActionMode, string> = {
  dev: "server",
  build: "all",
  check: "all",
  test: "all",
};

const TARGET_TITLES: Record<ActionMode, string> = {
  dev: "Which dev server do you want to start?",
  build: "Which build do you want to run?",
  check: "Which check do you want to run?",
  test: "Which test suite do you want to run?",
};

function needsDevAdminPrompt(mode: ActionMode, target: TargetChoice, parsed: ParsedCli): boolean {
  return (
    mode === "dev" &&
    parsed.admin === undefined &&
    (target.id === "server" || target.id === "server:embedded" || target.id === "all")
  );
}

async function runInteractiveFlow(
  rootDir: string,
  parsed: ParsedCli,
  initialEnv: EnvironmentReport,
): Promise<{
  mode: ActionMode;
  target: TargetChoice;
  devAdmin: boolean;
  env: EnvironmentReport;
} | null> {
  const tui = new TuiSession();
  const onSignal = () => {
    tui.exit();
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  let env = initialEnv;
  const stack: InteractiveScreen[] = [];

  if (parsed.mode === "hub") {
    stack.push({ kind: "hub" });
  } else if (parsed.mode === "doctor" || parsed.mode === "map") {
    stack.push({ kind: parsed.mode });
  } else {
    const mode = parsed.mode;
    if (parsed.target) {
      const target = resolveTarget(CATALOGS[mode], parsed.target);
      if (!target) {
        console.error(paint.red(`Unknown ${mode} target "${parsed.target}".`));
        console.error(`Available targets: ${CATALOGS[mode].map((c) => c.id).join(", ")}`);
        process.exit(1);
      }
      if (needsDevAdminPrompt(mode, target, parsed)) {
        stack.push({ kind: "admin", mode: "dev", target });
      } else {
        stack.push({ kind: "prereq", mode, target, devAdmin: parsed.admin ?? false });
      }
    } else {
      stack.push({ kind: "target", mode });
    }
  }

  try {
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const allowBack = stack.length > 1;

      if (top.kind === "hub") {
        const res = await tuiSelect<Exclude<Mode, "hub">>(tui, {
          title: "Choose an action",
          breadcrumb: "Hub",
          env,
          allowBack: false,
          initialIndex: top.cursor,
          items: [
            {
              value: "dev",
              label: "Start dev server",
              description: "Flux Server + Web UI, macOS player, Mobile, TV, Landing, or All",
            },
            {
              value: "build",
              label: "Build app / bundle",
              description: "Server, Web UI, macOS DMG, Android APK, TV APK, or Worker",
            },
            {
              value: "check",
              label: "Run checks",
              description: "Boundaries, format, typecheck, tests, or playback smoke",
            },
            {
              value: "test",
              label: "Run tests",
              description: "Shared packages, scripts, server, macOS, mobile, or TV",
            },
            {
              value: "doctor",
              label: "Environment doctor",
              description: "Inspect installed toolchains and missing prerequisites",
            },
            {
              value: "map",
              label: "Monorepo folder guide",
              description: "List all apps/* and packages/* and how to interact with them",
            },
          ],
        });
        if (res.kind === "quit") return null;
        if (res.kind === "back") continue;
        top.cursor = res.index;
        if (res.value === "doctor") stack.push({ kind: "doctor" });
        else if (res.value === "map") stack.push({ kind: "map" });
        else stack.push({ kind: "target", mode: res.value });
        continue;
      }

      if (top.kind === "doctor") {
        const res = await tuiInfo(tui, {
          title: "Environment Doctor",
          breadcrumb: allowBack ? "Hub › doctor" : "doctor",
          env,
          lines: formatDoctorLines(env),
        });
        if (res === "quit") return null;
        if (allowBack) stack.pop();
        else return null;
        continue;
      }

      if (top.kind === "map") {
        const res = await tuiInfo(tui, {
          title: "Folder & Workspace Guide",
          breadcrumb: allowBack ? "Hub › map" : "map",
          env,
          lines: formatMapLines(),
        });
        if (res === "quit") return null;
        if (allowBack) stack.pop();
        else return null;
        continue;
      }

      if (top.kind === "target") {
        const visible = CATALOGS[top.mode].filter((c) => !c.hidden);
        const res = await tuiSelect<TargetChoice>(tui, {
          title: TARGET_TITLES[top.mode],
          breadcrumb: allowBack ? `Hub › ${top.mode}` : top.mode,
          env,
          allowBack,
          initialIndex: top.cursor,
          items: visible.map((choice) => {
            const ok = validateTarget(choice, env).ok;
            const unsupported = choice.platforms && !choice.platforms.includes(env.platform);
            return {
              value: choice,
              label: `${choice.id.padEnd(15)} ${choice.label}`,
              description: choice.description,
              badge: ok
                ? "ready"
                : unsupported
                  ? `${choice.platforms!.join("/")} only`
                  : "missing prereq",
              badgeTone: ok ? "green" : unsupported ? "dim" : "yellow",
            };
          }),
        });
        if (res.kind === "quit") return null;
        if (res.kind === "back") {
          stack.pop();
          continue;
        }
        top.cursor = res.index;
        const target = res.value;
        if (needsDevAdminPrompt(top.mode, target, parsed)) {
          stack.push({ kind: "admin", mode: "dev", target });
        } else {
          stack.push({
            kind: "prereq",
            mode: top.mode,
            target,
            devAdmin: parsed.admin ?? false,
          });
        }
        continue;
      }

      if (top.kind === "admin") {
        const res = await tuiSelect<boolean>(tui, {
          title: "Enable one-click dev admin sign-in (FLUX_DEV_ADMIN=1)?",
          breadcrumb: allowBack
            ? `Hub › dev › ${top.target.id} › admin`
            : `dev › ${top.target.id} › admin`,
          env,
          allowBack,
          initialIndex: top.cursor,
          items: [
            {
              value: true,
              label: "Yes — Enable Dev Admin",
              badge: "Recommended",
              badgeTone: "green",
              description:
                "Prints a one-click login link on startup (skips /setup; local-only, best for general dev)",
            },
            {
              value: false,
              label: "No — Standard /setup flow",
              description: "Better when testing onboarding, account creation, or LAN pairing",
            },
          ],
        });
        if (res.kind === "quit") return null;
        if (res.kind === "back") {
          stack.pop();
          continue;
        }
        top.cursor = res.index;
        stack.push({
          kind: "prereq",
          mode: top.mode,
          target: top.target,
          devAdmin: res.value,
        });
        continue;
      }

      if (top.kind === "prereq") {
        const validation = validateTarget(top.target, env);
        if (validation.ok) {
          tui.exit();
          return {
            mode: top.mode,
            target: top.target,
            devAdmin: top.devAdmin,
            env,
          };
        }

        const plan = planRemediation(top.target, env);
        const preamble: string[] = [];
        if (plan.platformError) {
          preamble.push(paint.red(plan.platformError));
        } else {
          if (plan.autoInstallable.length > 0) {
            preamble.push(paint.bold("Can install automatically:"));
            for (const step of plan.autoInstallable) {
              const loc = step.cwd ? ` (in ${step.cwd})` : "";
              preamble.push(`  • ${step.label}: ${paint.dim(`${step.cmd.join(" ")}${loc}`)}`);
            }
          }
          if (plan.manualOnly.length > 0) {
            if (preamble.length) preamble.push("");
            preamble.push(paint.yellow("Manual setup or configuration required:"));
            for (const item of plan.manualOnly) {
              preamble.push(`  ✗ ${item.detail}`);
              preamble.push(`    ${paint.dim(item.instruction)}`);
            }
          }
        }

        const prereqItems: TuiSelectItem<"install" | "recheck">[] = [];
        if (!plan.platformError && plan.autoInstallable.length > 0) {
          prereqItems.push({
            value: "install",
            label: `Auto-install ${plan.autoInstallable.length} prerequisite(s)`,
            badge: "Recommended",
            badgeTone: "cyan",
            description: "Run the installers above, then re-check the environment",
          });
        }
        if (!plan.platformError) {
          prereqItems.push({
            value: "recheck",
            label: "Re-check environment",
            description: "Probe toolchains again after manual installation or configuration",
          });
        }

        const res = await tuiSelect<"install" | "recheck">(tui, {
          title: `Missing prerequisites for "${top.target.id}"`,
          breadcrumb: `${top.mode} › ${top.target.id} › setup`,
          env,
          allowBack,
          preamble,
          items: prereqItems,
        });
        if (res.kind === "quit") return null;
        if (res.kind === "back") {
          stack.pop();
          continue;
        }
        if (res.value === "install") {
          tui.exit();
          const code = executeSteps(
            plan.autoInstallable.map((step) => ({
              label: step.label,
              cmd: step.cmd,
              cwd: step.cwd,
              loadRepoEnv: true,
            })),
            rootDir,
            env,
          );
          env = await probeEnvironment(rootDir);
          if (code !== 0) {
            console.error("");
            console.error(
              paint.red("Automatic installation failed. Fix the error above and try again."),
            );
            process.exit(code);
          }
          continue;
        }
        if (res.value === "recheck") {
          env = await probeEnvironment(rootDir);
          continue;
        }
      }
    }
    return null;
  } finally {
    tui.exit();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

const macosDevReady = ({ checks }: EnvironmentReport) =>
  checks.mobileDeps.ok && checks.mpv.ok && checks.xcode.ok;

async function main(): Promise<void> {
  const rootDir = resolve(import.meta.dir, "..");
  const parsed = parseCli(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    return;
  }

  const interactive =
    Boolean(process.stdin.isTTY && process.stdout.isTTY) &&
    typeof process.stdin.setRawMode === "function" &&
    !parsed.ci &&
    !process.env.CI;
  const env = await probeEnvironment(rootDir);

  if (interactive) {
    if (parsed.mode === "doctor" && !parsed.target) {
      printDoctor(env);
      return;
    }
    if (parsed.mode === "map" && !parsed.target) {
      printMap();
      return;
    }

    const picked = await runInteractiveFlow(rootDir, parsed, env);
    if (!picked) return;

    const includeMacosDev = picked.env.platform === "darwin" && macosDevReady(picked.env);
    if (picked.mode === "dev" && picked.target.id === "all" && picked.env.checks.mobileDeps.ok) {
      console.log(
        paint.dim(
          "Note: apps/mobile is standalone; run `bun run dev -- mobile` in another terminal for NitroUI.",
        ),
      );
    }

    const steps = buildPlan(picked.mode, picked.target.id, {
      admin: picked.devAdmin,
      embedded: parsed.embedded,
      passthrough: parsed.passthrough,
      platform: picked.env.platform,
      includeMacosDev,
    });
    const code = executeSteps(steps, rootDir, picked.env);
    process.exit(code);
  }

  if (parsed.mode === "hub") {
    printMap();
    printDoctor(env);
    return;
  }
  if (parsed.mode === "doctor") {
    printDoctor(env);
    return;
  }
  if (parsed.mode === "map") {
    printMap();
    return;
  }

  const actionMode: ActionMode = parsed.mode;
  const choices = CATALOGS[actionMode];
  const selected = parsed.target
    ? resolveTarget(choices, parsed.target)
    : resolveTarget(choices, DEFAULTS[actionMode]);

  if (!selected) {
    if (parsed.target) {
      console.error(paint.red(`Unknown ${actionMode} target "${parsed.target}".`));
      console.error(`Available targets: ${choices.map((c) => c.id).join(", ")}`);
    }
    process.exit(1);
  }

  const validation = validateTarget(selected, env);
  if (!validation.ok) {
    const plan = planRemediation(selected, env);
    printRemediationText(selected.id, plan);
    console.error("");
    console.error(paint.dim("Run `bun run doctor` for the full environment report."));
    process.exit(1);
  }

  const includeMacosDev = env.platform === "darwin" && macosDevReady(env);
  if (actionMode === "dev" && selected.id === "all" && env.checks.mobileDeps.ok) {
    console.log(
      paint.dim(
        "Note: apps/mobile is standalone; run `bun run dev -- mobile` in another terminal for NitroUI.",
      ),
    );
  }

  const steps = buildPlan(actionMode, selected.id, {
    admin: parsed.admin ?? false,
    embedded: parsed.embedded,
    passthrough: parsed.passthrough,
    platform: env.platform,
    includeMacosDev,
  });
  const code = executeSteps(steps, rootDir, env);
  process.exit(code);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
