import { execFileSync } from "node:child_process";
import { createHash, verify, X509Certificate } from "node:crypto";
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const mobile = resolve("apps/mobile");
const output = "dist/release-mac";
const bundle = join(mobile, ".nitro/macos/bundle/release");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// Use the release worker from our pinned Nitro CLI, including its macOS platform
// override and runtime bootstrap. No Swift, Clang or Xcode build for a UI update.
export async function bundleMacUI(root: string, dir: string) {
  const cli = dirname(Bun.resolveSync("nitro-ui-macos/package.json", root));
  const bundler = dirname(Bun.resolveSync("nitro-ui-bundler/package.json", cli));
  const { readMacOSConfig } = await import(join(cli, "src/config.ts"));
  const config = await readMacOSConfig(root);
  execFileSync(
    process.execPath,
    [
      "--preload",
      join(cli, "src/preload.ts"),
      join(cli, "src/bundleWorker.ts"),
      "--bundler",
      bundler,
      "--mode",
      "release",
      "--entry",
      resolve(root, config.entry),
      "--output",
      join(dir, "main.hbc"),
      "--asset-catalog",
      join(dir, "NitroUIImages.xcassets"),
      "--framework-source",
      join(dir, "NitroUIFramework.c"),
      "--sourcemap-output",
      join(dir, "main.hbc.map"),
      "--react-compiler",
      String(config.reactCompiler),
      "--root",
      root,
      "--plugins",
      JSON.stringify(config.bundlerPlugins),
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        NITRO_UI_MACOS_BUNDLER_INLINE_PLATFORM: join(bundler, "src/inlinePlatform.ts"),
      },
    },
  );
}

export function macRuntime(dir: string) {
  const hash = createHash("sha256");
  // Unknown inputs force a DMG. The generated catalog covers assets imported from JS.
  hash.update(
    execFileSync(
      "git",
      [
        "ls-files",
        "-s",
        "-z",
        "--",
        "apps/mobile",
        "packages/api-client",
        "packages/media-core",
        "packages/media-text",
        "apps/macos/native",
        "apps/macos/include",
        "build",
        "scripts/package-nitro-macos.ts",
        "scripts/bundle-libmpv.ts",
        "scripts/mac-dmg.ts",
        "scripts/mac-update.ts",
        "scripts/ci/macos-release.sh",
        ".github/workflows/mac-app.yml",
        ":!apps/mobile/android",
        ":!apps/mobile/ios",
        ":!apps/mobile/scripts",
        ":!apps/mobile/.maestro",
        ":!apps/mobile/tests",
        ":!apps/mobile/README.md",
        ":!apps/mobile/release-notes.txt",
        ":(exclude,glob)apps/mobile/Modules/*/android/**",
        ...[
          "apps/mobile",
          "packages/api-client",
          "packages/media-core",
          "packages/media-text",
        ].flatMap((base) => [
          `:(exclude,glob)${base}/src/**/*.ts`,
          `:(exclude,glob)${base}/src/**/*.tsx`,
        ]),
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    ),
  );
  const framework = readFileSync(join(dir, "NitroUIFramework.c"));
  if (!framework.length) throw new Error("Empty Nitro framework");
  hash.update(framework);
  const catalog = join(dir, "NitroUIImages.xcassets");
  for (const name of readdirSync(catalog, { recursive: true, encoding: "utf8" }).sort()) {
    const path = join(catalog, name);
    if (statSync(path).isFile())
      hash
        .update(name)
        .update("\0")
        .update(sha(readFileSync(path)));
  }
  return hash.digest("hex");
}

export function previousMac(text: string, pin: string, build: number) {
  const [message, signature, certificate] = text.split("\n");
  if (!message || !signature || !certificate) throw new Error("Incomplete Mac update");
  const cert = new X509Certificate(Buffer.from(certificate, "base64"));
  if (
    sha(cert.raw) !== pin ||
    !verify("sha256", Buffer.from(`${message}\n`), cert.publicKey, Buffer.from(signature, "base64"))
  )
    throw new Error("Invalid Mac update signature");
  const match =
    /^flux-mac-v1\|([1-9]\d*)\|([1-9]\d*)\|\d+\.\d+\.\d+\|([a-f0-9]{64})\|(?:-|[a-f0-9]{64})$/.exec(
      message,
    );
  if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) >= build)
    throw new Error("Invalid or stale Mac update");
  return { native: Number(match[1]), runtime: match[3] };
}

if (import.meta.main) {
  const build = Number(process.env.FLUX_BUILD_NUMBER);
  const version = process.env.FLUX_RELEASE_VERSION ?? "";
  if (!Number.isSafeInteger(build) || build < 1 || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("Expected a reserved Mac release");
  const message = (native: number, runtime: string, digest: string) =>
    writeFileSync(
      join(output, "mac-message"),
      `flux-mac-v1|${native}|${build}|${version}|${runtime}|${digest}\n`,
    );

  if (process.argv[2] === "native") {
    // Always baseline the framework and assets actually compiled into this DMG.
    message(build, macRuntime(bundle), "-");
  } else {
    const response = await fetch(
      "https://github.com/Swastikdan/Flux/releases/download/mac-latest/mac.txt",
      {
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (response.status === 404) process.exit(0);
    if (!response.ok) throw new Error(`Mac channel returned HTTP ${response.status}`);
    const pin = execFileSync(
      "plutil",
      ["-extract", "FluxUpdateSigner", "raw", "apps/mobile/macos/Info.plist"],
      { encoding: "utf8" },
    ).trim();
    const previous = previousMac(await response.text(), pin, build);
    await bundleMacUI(mobile, bundle);
    const runtime = macRuntime(bundle);
    if (runtime === previous.runtime) {
      const file = join(bundle, "main.hbc");
      const bytes = readFileSync(file);
      if (!bytes.length || bytes.length > 16 * 1024 * 1024)
        throw new Error("Invalid Mac UI bundle size");
      copyFileSync(file, join(output, "Flux-Mac.hbc"));
      message(previous.native, runtime, sha(bytes));
    }
  }
}
