import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bundleLibmpv } from "@scripts/bundle-libmpv";

if (process.platform !== "darwin") throw new Error("Packaging requires macOS.");
const root = join(import.meta.dir, "..");
const cwd = join(root, "apps/mobile");
const config = JSON.parse(readFileSync(join(cwd, "macos/config.json"), "utf8"));
const output = join(cwd, "macos/build/release");
const app = join(output, config.name + ".app");
const libs = join(app, "Contents/Frameworks/mpv-libs");
const dmg = join(output, `Flux-Nitro-${config.version}-mac-${process.arch}.dmg`);
function run(command: string, ...args: string[]) {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

run("bun", "run", "macos:build", "--release");
if (!(await bundleLibmpv(root, libs)))
  throw new Error("Install mpv or set FLUX_LIBMPV_SOURCE.");
rmSync(join(libs, "libmpv.2.dylib.version"), { force: true });
for (const file of readdirSync(libs)) {
  if (file.endsWith(".dylib"))
    run("codesign", "--force", "--sign", "-", join(libs, file));
}
run("codesign", "--force", "--sign", "-", "--entitlements", "macos/Entitlements.plist", app);
run("codesign", "--verify", "--deep", "--strict", app);
run("hdiutil", "create", "-ov", "-format", "UDZO", "-volname", config.name, "-srcfolder", app, dmg);
run("hdiutil", "verify", dmg);
