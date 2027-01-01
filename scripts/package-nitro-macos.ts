/** Builds `apps/mobile` for the Mac and packages it as Flux.app, the release Mac app. */
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { bundleLibmpv } from "@scripts/bundle-libmpv";
import { capture, run, styledDmg, verifyRuntime } from "@scripts/mac-dmg";

if (process.platform !== "darwin" || process.arch !== "arm64")
  throw new Error("Package the Mac app on Apple Silicon macOS.");
const version = process.env.FLUX_RELEASE_VERSION || "0.0.1";
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("FLUX_RELEASE_VERSION must look like 1.2.3.");

const root = join(import.meta.dir, "..");
const mobile = join(root, "apps/mobile");
const output = join(root, "dist/player-mac");
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, ".package-"));
try {
  const image = join(staging, "image");
  const app = join(image, "Flux.app");
  const contents = join(app, "Contents");
  const libs = join(contents, "Frameworks/mpv-libs");
  const plist = join(contents, "Info.plist");
  mkdirSync(image);

  // config.json holds the development name and bundle ID, so a dev build never touches the installed app.
  process.chdir(mobile);
  run("bun", ["run", "macos:build", "--release"]);
  const { name, product } = await Bun.file(join(mobile, "macos/config.json")).json();
  renameSync(join(mobile, `macos/build/release/${name}.app`), app);

  if (!(await bundleLibmpv(root, libs)))
    throw new Error("Install mpv with Homebrew or set FLUX_LIBMPV_SOURCE.");
  rmSync(join(libs, "libmpv.2.dylib.version"), { force: true });
  const set = (key: string, value: string) =>
    run("plutil", ["-replace", key, "-string", value, plist]);
  set("CFBundleName", "Flux");
  set("CFBundleDisplayName", "Flux");
  // People who tested Flux Nitro keep their library, and macOS treats both as one app.
  set("CFBundleIdentifier", "com.flux.nitro");
  set("CFBundleShortVersionString", version);
  set("CFBundleVersion", process.env.FLUX_BUILD_NUMBER || version);
  set("LSMinimumSystemVersion", verifyRuntime(join(contents, "MacOS", product), libs));

  run("codesign", ["--force", "--sign", "-", "--entitlements", "macos/Entitlements.plist", app]);
  run("codesign", ["--verify", "--deep", "--strict", app]);

  symlinkSync("/Applications", join(image, "Applications"));
  const dmg = `Flux-${version}-mac-arm64.dmg`;
  styledDmg(image, staging, join(staging, dmg), "Flux", "Flux");
  rmSync(join(output, "Flux.app"), { recursive: true, force: true });
  renameSync(app, join(output, "Flux.app"));
  renameSync(join(staging, dmg), join(output, dmg));
  const minimum = capture("plutil", [
    "-extract",
    "LSMinimumSystemVersion",
    "raw",
    join(output, "Flux.app/Contents/Info.plist"),
  ]).trim();
  console.log(`Built Flux.app and ${dmg} in ${output} (macOS ${minimum}+).`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
