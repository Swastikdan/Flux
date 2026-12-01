import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

/// Rasterise every Flux app icon from the artwork in `apps/web/public` and the
/// shared mark below. macOS only: it uses `sips` and `iconutil`.

/** Flux accent blue, matching HeroUI's accent and the Rust app theme. */
const BLUE = "#0485F7";
const MARK_FRONT =
  "m24.9706 7.03309c-3.1242-3.1242-8.1896-3.1242-11.3137 0l-11.31375 11.31371c-3.124199 3.1242-3.124199 8.1895 0 11.3137l11.31375 11.3137c3.1241 3.1242 8.1895 3.1242 11.3137 0l5.3982-5.3983c-4.4939-1.7337-7.682-6.0944-7.682-11.1997 0-5.3087 3.4472-9.8123 8.2254-11.3943-.0935-.0982-.1884-.1955-.2848-.292z";
const MARK_BACK =
  "m30.3691 35.5798c1.3398.5168 2.7955.8001 4.3174.8001 6.6274 0 12-5.3726 12-12s-5.3726-12-12-12c-1.3185 0-2.5873.2126-3.774.6055 5.9623 6.2681 5.8675 16.1836-.2846 22.3356z";

/** The mark on a transparent square, `inset` = padding as a share of the canvas. */
function markSvg(fill: string, inset: number, size = 1024): string {
  const box = 48 / (1 - inset * 2);
  const pad = (box - 47) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-pad} ${-(box - 48) / 2} ${box} ${box}"><g fill="${fill}"><path d="${MARK_FRONT}"/><path d="${MARK_BACK}" opacity=".7"/></g></svg>`;
}

export async function generateIcons() {
  if (process.platform !== "darwin") {
    console.log("generateIcons: skipped (needs macOS sips/iconutil).");
    return;
  }
  const root = process.cwd();
  const tmp = "/tmp/.flux-icon-gen";
  await rm(tmp, { recursive: true, force: true });
  await mkdir(join(tmp, "Flux.iconset"), { recursive: true });
  const render = async (svg: string, out: string, size?: number) => {
    const src = join(tmp, "src.svg");
    await writeFile(src, svg);
    await mkdir(join(out, ".."), { recursive: true });
    execSync(`sips -s format png "${src}" --out "${out}" >/dev/null 2>&1`);
    if (size) execSync(`sips -z ${size} ${size} "${out}" >/dev/null 2>&1`);
  };

  // Android legacy and store icon: the full-bleed blue tile.
  const tile = join(root, "apps/web/public/app-icon.svg");
  const master = join(root, "build", "icon.png");
  execSync(`sips -s format png "${tile}" --out "${master}" >/dev/null 2>&1`);

  // Mac icon: the same tile at 824 of 1024 px, centred, per Apple's icon grid,
  // so it matches other apps in the Dock and Finder.
  const box = (48 * 1024) / 824;
  const pad = (box - 48) / 2;
  const mac = join(root, "build", "icon-mac.png");
  const tileSvg = await readFile(tile, "utf8");
  await render(tileSvg.replace('viewBox="0 0 48 48"', `viewBox="${-pad} ${-pad} ${box} ${box}"`), mac);
  for (const base of [16, 32, 128, 256, 512])
    for (const scale of [1, 2])
      execSync(
        `sips -z ${base * scale} ${base * scale} "${mac}" --out "${join(tmp, "Flux.iconset", `icon_${base}x${base}${scale === 2 ? "@2x" : ""}.png`)}" >/dev/null 2>&1`,
      );
  execSync(`iconutil -c icns "${join(tmp, "Flux.iconset")}" -o "${join(root, "build", "icon.icns")}"`);

  // Android adaptive icon: white mark inside the 66% safe zone over the blue
  // background colour set in app.config.ts, plus a themed monochrome layer.
  const mobile = join(root, "apps/mobile/assets");
  await render(markSvg("#ffffff", 0.27), join(mobile, "adaptive-foreground.png"));
  await render(markSvg("#ffffff", 0.27), join(mobile, "adaptive-monochrome.png"));
  await render(markSvg(BLUE, 0.04), join(mobile, "splash-icon.png"));

  // Menu bar template icon for the server app (black + alpha).
  const status = join(root, "apps/server-macos/Resources");
  await render(markSvg("#000000", 0.06), join(status, "status-icon.png"), 44);
  await render(markSvg("#000000", 0.06), join(status, "status-icon@2x.png"), 88);

  const res = join(root, "apps/mobile/android/app/src/main/res");
  if (existsSync(res)) {
    for (const [dir, size, fg] of [
      ["mipmap-mdpi", 48, 108],
      ["mipmap-hdpi", 72, 162],
      ["mipmap-xhdpi", 96, 216],
      ["mipmap-xxhdpi", 144, 324],
      ["mipmap-xxxhdpi", 192, 432],
    ] as const) {
      if (!existsSync(join(res, dir))) continue;
      for (const name of ["ic_launcher", "ic_launcher_round"])
        execSync(`sips -z ${size} ${size} "${master}" --out "${join(res, dir, `${name}.webp`)}" >/dev/null 2>&1`);
      await copyFile(join(mobile, "adaptive-foreground.png"), join(tmp, "fg.png"));
      execSync(`sips -z ${fg} ${fg} "${join(tmp, "fg.png")}" --out "${join(res, dir, "ic_launcher_foreground.webp")}" >/dev/null 2>&1`);
      execSync(`sips -z ${fg} ${fg} "${join(mobile, "adaptive-monochrome.png")}" --out "${join(res, dir, "ic_launcher_monochrome.webp")}" >/dev/null 2>&1`);
    }
  }

  await rm(tmp, { recursive: true, force: true });
  console.log("✓ Flux icons generated");
}

if (import.meta.main) {
  generateIcons().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
