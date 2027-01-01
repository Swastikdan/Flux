import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { bundleLibmpv } from "@scripts/bundle-libmpv";
import { capture, run, styledDmg, verifyRuntime } from "@scripts/mac-dmg";

const root = join(import.meta.dir, "..");
const player = join(root, "apps", "macos");
const output = join(root, "dist", "player-mac");
const executableName = "flux-player";

type VariantName = "beta" | "flux";
interface Variant {
  appName: string;
  bundleId: string;
  version: string;
  icon: string;
  dmgPrefix: string;
}

function variantName(): VariantName {
  const args = process.argv.slice(2);
  const index = args.indexOf("--variant");
  const value = index >= 0 ? args[index + 1] : "beta";
  if (value === "beta") return "beta";
  if (value === "flux" || value === "unified") return "flux";
  throw new Error("Use --variant beta or --variant flux.");
}

function bundleIcon(staging: string, resources: string, source: string) {
  const iconset = join(staging, "AppIcon.iconset");
  mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const filename = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      capture("sips", ["-z", pixels, pixels, source, "--out", join(iconset, filename)]);
    }
  }
  run("iconutil", ["-c", "icns", iconset, "-o", join(resources, "AppIcon.icns")]);
}

async function main() {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("Build the Mac app on Apple Silicon macOS with native Bun and Rust.");
  }

  const manifest = join(player, "Cargo.toml");
  const { packages }: { packages: { name: string; version: string }[] } = JSON.parse(
    // Run cargo from the player folder so its rust-toolchain.toml applies.
    capture(
      "cargo",
      ["metadata", "--locked", "--no-deps", "--format-version", "1", "--manifest-path", manifest],
      player,
    ),
  );
  const cargoVersion = packages.find(({ name }) => name === executableName)?.version;
  if (!cargoVersion || !/^\d+\.\d+\.\d+$/.test(cargoVersion))
    throw new Error("Expected a macOS-compatible version in Cargo.toml.");

  const variant = variantName();
  const versionOverride = process.env.FLUX_APP_VERSION?.trim();
  if (versionOverride && !/^\d+\.\d+\.\d+$/.test(versionOverride))
    throw new Error("FLUX_APP_VERSION must look like 1.2.3.");
  const stableVersion = readFileSync(join(player, "src", "variant.rs"), "utf8").match(
    /unwrap_or\("(\d+\.\d+\.\d+)"\)/,
  )?.[1];
  if (!stableVersion) throw new Error("Expected the stable app version in variant.rs.");
  const config: Variant =
    variant === "beta"
      ? {
          appName: "Flux Beta",
          bundleId: "com.flux.beta",
          version: cargoVersion,
          icon: join(root, "build", "icon-mac.png"),
          dmgPrefix: "Flux-Beta",
        }
      : {
          appName: "Flux",
          bundleId: "com.flux.desktop",
          version: versionOverride ?? stableVersion,
          icon: join(root, "build", "icon-mac.png"),
          dmgPrefix: "Flux",
        };

  const artifacts = capture(
    "cargo",
    [
      "build",
      "--locked",
      "--release",
      "--bin",
      executableName,
      "--message-format=json-render-diagnostics",
      "--manifest-path",
      manifest,
    ],
    player,
  );
  const binary = artifacts
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find(
      (message) =>
        message.reason === "compiler-artifact" &&
        message.target.name === executableName &&
        message.executable,
    )?.executable;
  if (!binary) throw new Error("Cargo did not report a release executable.");

  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(join(output, ".package-"));
  try {
    const imageRoot = join(staging, "image");
    const app = join(imageRoot, `${config.appName}.app`);
    const contents = join(app, "Contents");
    const resources = join(contents, "Resources");
    const frameworks = join(contents, "Frameworks");
    const executable = join(contents, "MacOS", executableName);
    mkdirSync(resources, { recursive: true });
    mkdirSync(join(contents, "MacOS"));
    copyFileSync(binary, executable);
    if (!(await bundleLibmpv(root, frameworks)))
      throw new Error("Install mpv with Homebrew or set FLUX_LIBMPV_SOURCE.");
    // Frameworks is reserved for signed code. The Electron-only version marker is plain text.
    rmSync(join(frameworks, "libmpv.2.dylib.version"), { force: true });
    const minimum = verifyRuntime(executable, frameworks);
    bundleIcon(staging, resources, config.icon);

    const plist = join(contents, "Info.plist");
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>${executableName}</string>
  <key>CFBundleIconFile</key><string>AppIcon.icns</string>
  <key>CFBundleIdentifier</key><string>${config.bundleId}</string>
  <key>CFBundleDisplayName</key><string>${config.appName}</string>
  <key>CFBundleName</key><string>${config.appName}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${config.version}</string>
  <key>CFBundleVersion</key><string>${process.env.FLUX_BUILD_NUMBER || config.version}</string>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key><string>Video</string>
      <key>CFBundleTypeRole</key><string>Viewer</string>
      <key>LSHandlerRank</key><string>Alternate</string>
      <key>LSItemContentTypes</key><array><string>public.movie</string></array>
    </dict>
    <dict>
      <key>CFBundleTypeName</key><string>Video File</string>
      <key>CFBundleTypeRole</key><string>Viewer</string>
      <key>LSHandlerRank</key><string>Alternate</string>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>mkv</string><string>mp4</string><string>m4v</string><string>mov</string>
        <string>avi</string><string>webm</string><string>ts</string><string>m2ts</string>
        <string>wmv</string><string>flv</string><string>mpg</string><string>mpeg</string>
      </array>
    </dict>
  </array>
  <key>LSMinimumSystemVersion</key><string>${minimum}</string>
  <key>LSEnvironment</key>
  <dict>
    <key>FLUX_APP_VARIANT</key><string>${variant}</string>
  </dict>
</dict>
</plist>
`,
    );
    run("plutil", ["-lint", plist]);
    run("codesign", ["--force", "--sign", "-", app]);
    run("codesign", ["--verify", "--deep", "--strict", app]);

    symlinkSync("/Applications", join(imageRoot, "Applications"));
    const dmgName = `${config.dmgPrefix}-${config.version}-mac-arm64.dmg`;
    const dmg = join(staging, dmgName);
    styledDmg(imageRoot, staging, dmg, config.appName, config.dmgPrefix);

    const finalApp = join(output, basename(app));
    rmSync(finalApp, { recursive: true, force: true });
    renameSync(app, finalApp);
    renameSync(dmg, join(output, dmgName));
    console.log(`Built ${basename(finalApp)} and ${dmgName} in ${output} (macOS ${minimum}+).`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

await main();
