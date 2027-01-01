import { expect, test } from "bun:test";
import {
  BUILD_TARGETS,
  buildPlan,
  CHECK_TARGETS,
  DEV_TARGETS,
  type EnvironmentReport,
  MONOREPO_MAP,
  parseCli,
  parseTuiKey,
  planRemediation,
  resolveTarget,
  TEST_TARGETS,
  validateTarget,
} from "@scripts/monorepo";

function fakeEnv(
  platform: NodeJS.Platform,
  overrides: Partial<EnvironmentReport["checks"]> = {},
  tools: Partial<EnvironmentReport["tools"]> = {},
): EnvironmentReport {
  return {
    platform,
    arch: platform === "darwin" ? "arm64" : "x64",
    bunVersion: "1.4.4",
    hasEnvFile: true,
    hasLocalEnvFile: false,
    tools: {
      hasBrew: platform === "darwin",
      hasXcodebuild: platform === "darwin",
      hasRustup: true,
      ...tools,
    },
    envOverrides: {},
    checks: {
      rootDeps: { ok: true, detail: "ok" },
      mobileDeps: { ok: true, detail: "ok" },
      rust: { ok: true, detail: "ok" },
      ffmpeg: { ok: true, detail: "ok" },
      ffmpegLibx264: { ok: true, detail: "ok" },
      customFfmpeg: { ok: false, detail: "missing", fix: "Run `bun run ffmpeg:minimal`" },
      mpv: { ok: platform === "darwin", detail: "ok" },
      swift: { ok: platform === "darwin", detail: "ok" },
      xcode: { ok: platform === "darwin", detail: "ok" },
      metal: { ok: platform === "darwin", detail: "ok" },
      java: { ok: true, detail: "ok" },
      androidSdk: { ok: true, detail: "ok" },
      adbDevice: { ok: true, detail: "ok" },
      ...overrides,
    },
  };
}

test("parseCli parses modes, targets, flags, and passthrough args", () => {
  expect(parseCli([])).toEqual({
    mode: "hub",
    target: undefined,
    admin: undefined,
    embedded: false,
    ci: false,
    help: false,
    passthrough: [],
  });
  expect(parseCli(["dev", "macos", "--admin"])).toEqual({
    mode: "dev",
    target: "macos",
    admin: true,
    embedded: false,
    ci: false,
    help: false,
    passthrough: [],
  });
  expect(parseCli(["dev", "server", "--no-admin", "--embedded"])).toEqual({
    mode: "dev",
    target: "server",
    admin: false,
    embedded: true,
    ci: false,
    help: false,
    passthrough: [],
  });
  expect(parseCli(["check", "--ci"])).toEqual({
    mode: "check",
    target: undefined,
    admin: undefined,
    embedded: false,
    ci: true,
    help: false,
    passthrough: [],
  });
  expect(parseCli(["info"])).toEqual({
    mode: "map",
    target: undefined,
    admin: undefined,
    embedded: false,
    ci: false,
    help: false,
    passthrough: [],
  });
  expect(parseCli(["dev", "mobile", "--", "--device", "emulator-5554"])).toEqual({
    mode: "dev",
    target: "mobile",
    admin: undefined,
    embedded: false,
    ci: false,
    help: false,
    passthrough: ["--device", "emulator-5554"],
  });
});

test("resolveTarget matches ids and aliases across catalogs", () => {
  expect(resolveTarget(DEV_TARGETS, "mac")?.id).toBe("macos");
  expect(resolveTarget(DEV_TARGETS, "mac:rust")?.id).toBe("macos:rust");
  expect(resolveTarget(TEST_TARGETS, "macos")?.id).toBe("mobile");
  expect(resolveTarget(DEV_TARGETS, "all")?.id).toBe("all");
  expect(resolveTarget(DEV_TARGETS, "server+web")?.id).toBe("server");
  expect(resolveTarget(DEV_TARGETS, "web")?.hidden).toBe(true);
  expect(resolveTarget(BUILD_TARGETS, "backend")?.id).toBe("server");
  expect(resolveTarget(BUILD_TARGETS, "worker")?.id).toBe("landing");
  expect(resolveTarget(CHECK_TARGETS, "CI")?.id).toBe("all");
  expect(resolveTarget(TEST_TARGETS, "nitro")?.id).toBe("mobile");
  expect(resolveTarget(DEV_TARGETS, "nonexistent")).toBeUndefined();
});

test("validateTarget blocks unsupported platforms and missing prerequisites", () => {
  const macTarget = resolveTarget(DEV_TARGETS, "macos")!;
  expect(validateTarget(macTarget, fakeEnv("darwin")).ok).toBe(true);

  const linuxCheck = validateTarget(macTarget, fakeEnv("linux"));
  expect(linuxCheck.ok).toBe(false);
  expect(linuxCheck.errors.some((e) => e.includes("requires darwin"))).toBe(true);

  const serverBuild = resolveTarget(BUILD_TARGETS, "server:minimal")!;
  const minimalCheck = validateTarget(serverBuild, fakeEnv("darwin"));
  expect(minimalCheck.ok).toBe(false);
  expect(minimalCheck.errors).toEqual(["missing -> Run `bun run ffmpeg:minimal`"]);
});

test("planRemediation separates auto-installable steps from manual configuration", () => {
  const macTarget = resolveTarget(DEV_TARGETS, "macos:rust")!;
  const macPlan = planRemediation(
    macTarget,
    fakeEnv("darwin", {
      rootDeps: { ok: false, detail: "missing" },
      mpv: { ok: false, detail: "libmpv missing" },
      metal: { ok: false, detail: "Metal missing" },
    }),
  );
  expect(macPlan.autoInstallable.map((s) => s.cmd)).toEqual([
    ["bun", "install"],
    ["brew", "install", "mpv"],
    ["xcodebuild", "-downloadComponent", "metalToolchain"],
  ]);
  expect(macPlan.manualOnly).toEqual([]);

  const tvTarget = resolveTarget(DEV_TARGETS, "tv")!;
  const tvPlan = planRemediation(
    tvTarget,
    fakeEnv(
      "linux",
      {
        java: { ok: false, detail: "JDK 17 not found", fix: "Install JDK 17" },
        androidSdk: { ok: false, detail: "Android SDK not found", fix: "Set ANDROID_HOME" },
        adbDevice: { ok: false, detail: "No ADB device connected", fix: "Connect adb" },
      },
      { hasBrew: false },
    ),
  );
  expect(tvPlan.autoInstallable).toEqual([]);
  expect(tvPlan.manualOnly.map((m) => m.key)).toEqual(["java", "androidSdk", "adbDevice"]);

  const devServer = resolveTarget(DEV_TARGETS, "server")!;
  const devFfmpegPlan = planRemediation(
    devServer,
    fakeEnv("linux", {
      ffmpeg: { ok: false, detail: "no ffmpeg" },
    }),
  );
  expect(devFfmpegPlan.autoInstallable.map((s) => s.cmd)).toEqual([
    ["node", "scripts/install-ffmpeg.mjs"],
  ]);

  const checkAll = resolveTarget(CHECK_TARGETS, "all")!;
  const ffmpegPlan = planRemediation(
    checkAll,
    fakeEnv("darwin", {
      ffmpegLibx264: { ok: false, detail: "no libx264" },
    }),
  );
  expect(ffmpegPlan.autoInstallable.map((s) => s.cmd)).toEqual([["brew", "install", "ffmpeg"]]);
});

test("buildPlan delegates workspace targets through Turborepo", () => {
  expect(buildPlan("dev", "all", { platform: "darwin", includeMacosDev: true })[0]).toMatchObject({
    cmd: [
      "turbo",
      "run",
      "dev",
      "dev:mac",
      "--filter=@flux/server",
      "--filter=@flux/web",
      "--filter=@flux/landing",
      "--filter=//",
    ],
    loadRepoEnv: true,
  });
  expect(buildPlan("dev", "all", { platform: "linux", includeMacosDev: false })[0]?.cmd).toEqual([
    "turbo",
    "run",
    "dev",
    "--filter=@flux/server",
    "--filter=@flux/web",
    "--filter=@flux/landing",
  ]);

  expect(buildPlan("dev", "server", { admin: true })[0]).toMatchObject({
    cmd: ["turbo", "run", "dev", "--filter=@flux/server", "--filter=@flux/web"],
    env: { FLUX_DEV_ADMIN: "1" },
    loadRepoEnv: true,
  });
  expect(buildPlan("dev", "server", { embedded: true }).map((s) => s.cmd)).toEqual([
    ["turbo", "run", "build", "--filter=@flux/web"],
    ["turbo", "run", "dev", "--filter=@flux/server"],
  ]);

  expect(buildPlan("dev", "macos")[0]?.cmd).toEqual(["bun", "run", "dev:mac"]);
  expect(buildPlan("build", "macos")[0]?.cmd).toEqual(["bun", "run", "build:mac"]);
  expect(buildPlan("build", "server:mac")[0]?.cmd).toEqual([
    "turbo",
    "run",
    "build",
    "--filter=@flux/server-macos",
  ]);

  expect(buildPlan("check", "all").map((s) => s.cmd)).toEqual([
    [
      "turbo",
      "run",
      "arch:check",
      "typecheck",
      "typecheck:scripts",
      "test",
      "test:scripts",
      "--filter=!@flux/server",
      "--filter=!@flux/macos",
      "--filter=!@flux/server-macos",
      "--filter=!@flux/tv",
    ],
    ["cargo", "test", "--release"],
    ["bun", "--no-env-file", "scripts/smoke-playback.ts"],
  ]);

  expect(buildPlan("check", "quick")[0]?.cmd).toEqual([
    "turbo",
    "run",
    "arch:check",
    "format:check",
    "typecheck",
    "typecheck:scripts",
    "test",
    "test:scripts",
    "--filter=!@flux/server",
    "--filter=!@flux/macos",
    "--filter=!@flux/server-macos",
    "--filter=!@flux/tv",
  ]);
});

test("MONOREPO_MAP documents every app and package directory", () => {
  const paths = new Set(MONOREPO_MAP.map((entry) => entry.path));
  for (const expected of [
    "apps/server",
    "apps/web",
    "apps/macos",
    "apps/server-macos",
    "apps/mobile",
    "apps/tv",
    "apps/landing",
    "packages/api-client",
    "packages/media-core",
    "packages/media-text",
    "packages/itch-downloads",
    "packages/tsconfig",
  ]) {
    expect(paths.has(expected)).toBe(true);
  }
});

test("parseTuiKey maps arrows, back, quit, digits, and enter", () => {
  expect(parseTuiKey("\x1b[A")).toEqual({ type: "up" });
  expect(parseTuiKey("\x1b[B")).toEqual({ type: "down" });
  expect(parseTuiKey("\x1b[D")).toEqual({ type: "back" });
  expect(parseTuiKey("\x1b")).toEqual({ type: "back" });
  expect(parseTuiKey("b")).toEqual({ type: "back" });
  expect(parseTuiKey("q")).toEqual({ type: "quit" });
  expect(parseTuiKey("\r")).toEqual({ type: "enter" });
  expect(parseTuiKey("\x03")).toEqual({ type: "ctrl-c" });
  expect(parseTuiKey("3")).toEqual({ type: "digit", value: 3 });
});
