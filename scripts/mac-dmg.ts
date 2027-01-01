/** The branded disk image and the library check both Mac player packages share. */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const root = join(import.meta.dir, "..");

export function capture(command: string, args: string[], cwd?: string): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed (${result.signal ?? result.status}).`);
  return result.stdout;
}

export function run(command: string, args: string[]) {
  execFileSync(command, args, { stdio: "inherit" });
}

/** Render the branded installer background and merge it into a retina TIFF. */
function dmgBackground(staging: string): string {
  const source = join(root, "build", "player-dmg-background.svg");
  const retina = join(staging, "dmg-background@2x.png");
  const standard = join(staging, "dmg-background.png");
  const tiff = join(staging, "dmg-background.tiff");
  capture("sips", ["-s", "format", "png", source, "--out", retina]);
  capture("sips", ["-z", "400", "640", retina, "--out", standard]);
  capture("tiffutil", ["-cathidpicheck", standard, retina, "-out", tiff]);
  return tiff;
}

/** Detach a stale installer volume so Finder never bakes a " 2" suffix into .DS_Store. */
function detachStalePlayerVolumes(appName: string) {
  const pattern = new RegExp(`^${appName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\d+)?$`);
  try {
    for (const name of readdirSync("/Volumes")) {
      if (!pattern.test(name)) continue;
      try {
        execFileSync("hdiutil", ["detach", `/Volumes/${name}`, "-force"], {
          stdio: "ignore",
          timeout: 15_000,
        });
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* /Volumes unavailable */
  }
}

function attachWritable(dmg: string): string {
  const info = capture("hdiutil", [
    "attach",
    "-readwrite",
    "-noverify",
    "-noautoopen",
    "-plist",
    dmg,
  ]);
  const match = info.match(/<key>mount-point<\/key>\s*<string>([^<]+)<\/string>/);
  if (!match) throw new Error("hdiutil attach did not report a mount point.");
  return match[1].replaceAll("&amp;", "&");
}

/**
 * Author the Finder window, icon positions and background, then compress.
 * Flux.app uses a saved layout because CI Macs can't always automate Finder.
 * The layout names the volume and the app, so Flux Beta still asks Finder.
 */
export function styledDmg(
  imageRoot: string,
  staging: string,
  dmg: string,
  appName: string,
  tag: string,
) {
  const background = join(imageRoot, ".background");
  mkdirSync(background);
  copyFileSync(dmgBackground(staging), join(background, "background.tiff"));
  const savedLayout = appName === "Flux";
  if (savedLayout)
    copyFileSync(join(root, "build", "flux-dmg-layout.DS_Store"), join(imageRoot, ".DS_Store"));
  detachStalePlayerVolumes(appName);
  const rw = join(staging, `${tag}-rw.dmg`);
  run("hdiutil", [
    "create",
    "-srcfolder",
    imageRoot,
    "-volname",
    appName,
    "-fs",
    "HFS+",
    "-format",
    "UDRW",
    "-ov",
    rw,
  ]);
  const mount = attachWritable(rw);
  try {
    const script = `
with timeout of 120 seconds
  tell application "Finder"
    tell disk "${appName}"
      open
      set current view of container window to icon view
      set toolbar visible of container window to false
      set statusbar visible of container window to false
      set the bounds of container window to {400, 36, 1040, 436}
      set viewOptions to the icon view options of container window
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to 96
      set text size of viewOptions to 13
      set background picture of viewOptions to file ".background:background.tiff"
      set position of item "${appName}.app" of container window to {162, 188}
      set position of item "Applications" of container window to {470, 188}
      update without registering applications
      delay 2
      close
    end tell
  end tell
end timeout
`;
    if (!savedLayout) run("osascript", ["-e", script]);
    // Finder normalizes the volume root while writing .DS_Store; restore the
    // custom icon afterwards so it survives the detach/convert.
    copyFileSync(
      join(imageRoot, `${appName}.app`, "Contents", "Resources", "AppIcon.icns"),
      join(mount, ".VolumeIcon.icns"),
    );
    run("SetFile", ["-a", "C", mount]);
  } finally {
    try {
      execFileSync("hdiutil", ["detach", mount, "-force"], { stdio: "ignore", timeout: 30_000 });
    } catch {
      /* already detached */
    }
  }

  rmSync(dmg, { force: true });
  run("hdiutil", ["convert", rw, "-format", "UDZO", "-imagekey", "zlib-level=9", "-o", dmg]);
  rmSync(rw, { force: true });
}

/** Checks that the bundle is self-contained and returns the oldest macOS it runs on. */
export function verifyRuntime(executable: string, frameworks: string): string {
  const libraryNames = new Set(readdirSync(frameworks).filter((name) => name.endsWith(".dylib")));
  if (!libraryNames.has("libmpv.2.dylib")) throw new Error("The bundle is missing libmpv.2.dylib.");
  let minimum = "11.0";
  for (const file of [executable, ...Array.from(libraryNames, (name) => join(frameworks, name))]) {
    const build = capture("vtool", ["-arch", "arm64", "-show-build", file]);
    const version = build.match(/^\s*(?:minos|version)\s+(\d+(?:\.\d+)+)/m)?.[1];
    if (!version)
      throw new Error(`Cannot determine the arm64 macOS deployment target of ${basename(file)}.`);
    if (version.localeCompare(minimum, "en", { numeric: true }) > 0) minimum = version;

    const links = capture("otool", ["-arch", "arm64", "-L", file]);
    for (const [, dependency] of links.matchAll(/^\s+(.+) \(compatibility version/gm)) {
      if (/^\/(System\/Library|usr\/lib|Library\/Apple)\//.test(dependency)) continue;
      if (
        file !== executable &&
        dependency.startsWith("@loader_path/") &&
        libraryNames.has(dependency.slice("@loader_path/".length))
      )
        continue;
      throw new Error(
        `${basename(file)} depends on ${dependency}, which is outside the app bundle.`,
      );
    }
  }
  return minimum;
}
