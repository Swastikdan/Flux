import { expect, test } from "bun:test";
import { buildTargets } from "@scripts/build-targets";
const selected = (files: string[], target = "") =>
  Object.entries(buildTargets(files, target))
    .filter(([, value]) => value)
    .map(([key]) => key);
test("legacy Expo changes do not trigger a release", () => {
  for (const file of [
    "apps/mobile/src/app/_layout.tsx",
    "packages/local-library/src/library.ts",
    "scripts/native/build-preview.ts",
    "licenses/mobile-supplemental.json",
  ])
    expect(selected([file])).toEqual([]);
});
test("Nitro changes release only the Android phone app", () => {
  for (const file of [
    "apps/nitro-flux/src/App.tsx",
    "apps/nitro-flux/scripts/build-android-release.sh",
    "apps/nitro-flux/android/app/build.gradle.kts",
  ])
    expect(selected([file])).toEqual(["mobile"]);
});
test("TV app changes release only the TV app", () => {
  for (const file of ["apps/tv/app/src/main/java/app/flux/tv/Flux.kt", "apps/tv/app/build.gradle.kts"])
    expect(selected([file])).toEqual(["tv"]);
});
test("backend and web UI changes release the server", () => {
  for (const file of [
    "apps/server/src/auth.rs",
    "apps/server/Cargo.lock",
    "scripts/build-server.ts",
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
  expect(selected(["packages/api-client/src/types.ts"])).toEqual(["server"]);
});
test("Rust macOS app changes release only the Mac app", () => {
  for (const file of [
    "apps/macos/src/app.rs",
    "apps/macos/Cargo.lock",
    "apps/macos/include/mpv/client.h",
    "scripts/package-player-macos.ts",
    "scripts/bundle-libmpv.ts",
  ])
    expect(selected([file])).toEqual(["macos"]);
  expect(selected(["build/icon.png"])).toEqual(["macos"]);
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
