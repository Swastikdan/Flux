import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = join(import.meta.dir, "..");
const blue = "#2563EB";
const svgContents = (svg: string) => svg.trim().replace(/^<svg[^>]*>\n?/, "").replace(/<\/svg>$/, "");

export async function generateIcons() {
  if (process.platform !== "darwin") {
    console.log("generateIcons: skipped (needs macOS sips/iconutil).");
    return;
  }
  const tmp = await mkdtemp(join(tmpdir(), "flux-icons-"));
  try {
    const brand = join(root, "apps/nitro-flux/src/assets/brand");
    const tile = await readFile(join(brand, "flux-beta-full.svg"), "utf8");
    const masterSvg = tile.replace('width="48" height="48"', 'width="1024" height="1024"');
    const scratch = join(tmp, "icon.svg");
    const render = async (svg: string, out: string) => {
      await writeFile(scratch, svg);
      execFileSync("sips", ["-s", "format", "png", scratch, "--out", out]);
    };

    const web = join(root, "apps/web/public");
    await writeFile(join(web, "app-icon.svg"), masterSvg);
    await writeFile(join(web, "client-icon.svg"), masterSvg);
    await writeFile(join(web, "favicon.svg"), tile);
    await writeFile(join(web, "icon.svg"), tile);
    const maskable = masterSvg.replace(/>\n/, `>
<rect width="48" height="48" fill="${blue}"/>
<g transform="translate(4.8 4.8) scale(.8)">
`).replace("</svg>", "</g>\n</svg>");
    await writeFile(join(web, "client-icon-maskable.svg"), maskable);
    await writeFile(join(root, "apps/macos/assets/icons/flux-logo.svg"), tile);

    const master = join(root, "build/icon.png");
    await render(masterSvg, master);

    // The macOS player and server use the same inset tile for Finder and the Dock.
    const box = (48 * 1024) / 824;
    const pad = (box - 48) / 2;
    const mac = join(root, "build/icon-mac.png");
    await render(
      masterSvg.replace('viewBox="0 0 48 48"', `viewBox="${-pad} ${-pad} ${box} ${box}"`),
      mac,
    );
    const iconset = join(tmp, "Flux.iconset");
    await mkdir(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const pixels = String(size * scale);
        const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
        execFileSync("sips", ["-z", pixels, pixels, mac, "--out", join(iconset, name)]);
      }
    }
    execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(root, "build/icon.icns")]);

    const mobile = join(root, "apps/mobile/assets");
    await copyFile(master, join(mobile, "splash-icon.png"));
    await render(await readFile(join(brand, "flux-beta-foreground.svg"), "utf8"), join(mobile, "adaptive-foreground.png"));
    const monochrome = svgContents(await readFile(join(brand, "flux-beta-monochrome.svg"), "utf8"));
    await render(
      `<svg width="432" height="432" viewBox="-12 -12 72 72" xmlns="http://www.w3.org/2000/svg">${monochrome}</svg>`,
      join(mobile, "adaptive-monochrome.png"),
    );

    // AppKit tints the menu-bar template to match the system appearance.
    const status = join(root, "apps/server-macos/Resources");
    for (const [size, name] of [[44, "status-icon.png"], [88, "status-icon@2x.png"]] as const) {
      await render(
        `<svg width="${size}" height="${size}" viewBox="7 7 34 34" xmlns="http://www.w3.org/2000/svg"><g fill="black">${monochrome}</g></svg>`,
        join(status, name),
      );
    }

    const tv = join(root, "apps/tv/app/src/main/res");
    for (const [size, path] of [[192, "mipmap-xhdpi/ic_launcher.png"], [96, "drawable-xhdpi/banner_icon.png"]] as const) {
      execFileSync("sips", ["-z", String(size), String(size), master, "--out", join(tv, path)]);
    }
    await render(
      await readFile(join(root, "apps/tv/banner.svg"), "utf8"),
      join(tv, "drawable-xhdpi/banner_art.png"),
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  generateIcons().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
