import { expect, test } from "bun:test";
import { buildTargets, testsRustMac } from "@scripts/build-targets";
import { needsWorker, reusableJobs, reusablePackages } from "@scripts/ci/release-plan";

const selected = (files: string[], target = "") =>
  Object.entries(buildTargets(files, target))
    .filter(([, value]) => value)
    .map(([key]) => key);
test("Nitro changes release the apps they are part of", () => {
  for (const file of [
    "apps/mobile/src/App.tsx",
    "apps/mobile/Modules/FluxLibrary/ios/MacUpdate.swift",
    "apps/mobile/bun.lock",
  ])
    expect(selected([file])).toEqual(["macos", "mobile"]);
  expect(selected(["apps/mobile/ios/NitroUI/AppDelegate.swift"])).toEqual([]);
  for (const file of [
    "apps/mobile/scripts/build-android-release.sh",
    "apps/mobile/android/app/build.gradle.kts",
  ])
    expect(selected([file])).toEqual(["mobile"]);
});
test("TV app changes release only the TV app", () => {
  for (const file of [
    "apps/tv/app/src/main/java/app/flux/tv/Flux.kt",
    "apps/tv/app/build.gradle.kts",
  ])
    expect(selected([file])).toEqual(["tv"]);
});
test("backend and web UI changes release the server", () => {
  for (const file of [
    "apps/server/src/auth.rs",
    "apps/server/Cargo.lock",
    "scripts/build-server.ts",
    "scripts/precompress-web.ts",
    "apps/web/src/routes/index.tsx",
    "scripts/install-macos-ffmpeg.mjs",
    "scripts/install-ffmpeg.mjs",
    "scripts/find-ffmpeg.ts",
    ".github/actions/package-server/action.yml",
    "scripts/publish-release.sh",
    "apps/server-macos/Sources/main.swift",
    "scripts/package-server-macos.ts",
  ])
    expect(selected([file])).toEqual(["server"]);
  expect(selected(["packages/api-client/src/contracts/routes.json"])).toEqual([
    "macos",
    "server",
    "mobile",
  ]);
  expect(selected(["packages/api-client/src/types.ts"])).toEqual(["macos", "server", "mobile"]);
});
test("Mac packaging changes release only the Mac app", () => {
  for (const file of [
    "apps/mobile/macos/Sources/FluxNitro/main.swift",
    ".github/workflows/mac-app.yml",
    "scripts/package-nitro-macos.ts",
    "scripts/mac-dmg.ts",
    "scripts/mac-update.ts",
    "scripts/ci/macos-release.sh",
    "apps/macos/native/flux_mpv.mm",
    "apps/macos/include/mpv/client.h",
    "scripts/bundle-libmpv.ts",
  ])
    expect(selected([file])).toEqual(["macos"]);
  expect(selected(["build/icon.png"])).toEqual(["macos"]);
});
test("changing shared playback code invalidates the Mac installer on retries", () => {
  const files = ["apps/macos/native/mpv_api.mm"];
  expect(reusableJobs(files, buildTargets(files)).mac_app).toBe(false);
});

test("the Rust macOS app is tested but no longer released", () => {
  expect(selected(["apps/macos/src/app.rs", "scripts/package-player-macos.ts"])).toEqual([]);
  expect(testsRustMac(["apps/macos/src/app.rs"])).toBe(true);
  expect(testsRustMac(["packages/media-core/src/lib.rs"])).toBe(true);
  expect(testsRustMac(["apps/mobile/src/App.tsx"])).toBe(false);
});
test("shared media core releases every app that consumes it", () => {
  expect(selected(["packages/media-core/src/lib.rs"])).toEqual(["macos", "server", "mobile"]);
  expect(selected(["packages/media-core/spec/media.json"])).toEqual(["macos", "server", "mobile"]);
  expect(selected(["packages/media-core/src/index.ts"])).toEqual(["macos", "server", "mobile"]);
});
test("manual targets, shared inputs and documentation", () => {
  expect(selected([], "backend")).toEqual(["server"]);
  expect(selected([], "mobile")).toEqual(["mobile"]);
  expect(selected([], "nitro")).toEqual(["mobile"]);
  expect(selected([], "macos")).toEqual(["macos"]);
  expect(selected(["README.md", "docs/API.md"])).toEqual([]);
  for (const file of ["bun.lock", "turbo.json", ".github/workflows/release.yml"])
    expect(selected([file])).toEqual(["macos", "server", "mobile", "tv"]);
  expect(selected([], "all")).toEqual(["macos", "server", "mobile", "tv"]);
  expect(() => selected([], "desktop")).toThrow();
  expect(() => selected([], "web")).toThrow();
});

test("TV fixes preserve unrelated checks and packages, shared changes invalidate them", () => {
  const all = buildTargets([], "all");
  expect(reusableJobs(["apps/tv/app/build.gradle.kts"], all)).toEqual({
    checks: true,
    worker: true,
    mac_tests: true,
    android: true,
    windows: true,
    tv: false,
    linux: true,
    mac: true,
    mac_app: true,
  });
  for (const path of [
    "bun.lock",
    ".github/workflows/release.yml",
    "packages/media-core/src/lib.rs",
  ]) {
    expect(Object.values(reusableJobs(["apps/tv/app/Flux.kt", path], all))).not.toContain(true);
  }
});

test("release retries require matching successful versioned jobs and unexpired packages", () => {
  const all = buildTargets([], "all");
  const allowed = reusableJobs(["apps/tv/app/Flux.kt"], all);
  const jobs = [
    { name: "Android APK 1.0.1-build.2001", conclusion: "success" },
    { name: "TV APK 1.0.1-build.2001", conclusion: "success" },
    { name: "Backend (linux-x64) 1.0.1-build.2001", conclusion: "failure" },
    { name: "Mac (backend, server app) 1.0.1-build.2001", conclusion: "success" },
  ];
  const artifacts = ["android", "tv", "flux-server-linux-x64", "macos"].map((name) => ({
    name,
    expired: name === "macos",
  }));
  expect(reusablePackages(allowed, jobs, artifacts, "1.0.1", "2001")).toEqual({
    android: "android",
  });
  expect(reusablePackages(allowed, jobs, artifacts, "1.0.2", "2001")).toEqual({});
  expect(reusablePackages(allowed, jobs, artifacts, "1.0.1", "2002")).toEqual({});
  expect(reusablePackages(allowed, jobs, [], "1.0.1", "2001")).toEqual({});
  expect(
    reusablePackages(
      allowed,
      [{ name: "Android APK", conclusion: "success" }],
      artifacts,
      "1.0.1",
      "2001",
    ),
  ).toEqual({});
});

test("only independent app changes can skip Worker validation", () => {
  const apps = ["mobile", "macos", "tv", "web", "server", "server-macos"];
  const files = apps.map((app) => `apps/${app}/src/file`);
  expect(needsWorker(files)).toBe(false);
  for (const path of [
    "apps/landing/src/index.ts",
    "packages/itch-downloads/index.ts",
    "apps/mobile-other/file",
    ".github/workflows/deploy-itch-worker.yml",
    "bun.lock",
    "package.json",
  ])
    expect(needsWorker([...files, path])).toBe(true);
});
