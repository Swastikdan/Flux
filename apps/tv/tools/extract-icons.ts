/// Generates the Android TV vector drawables from the shared Keyline icon set.
///
/// The web app, macOS app and TV app all use rounded Keyline corners. Transport
/// controls use the filled cut for legibility at TV distance; everything else
/// uses the stroke cut.
///
/// Run from the repository root: `bun apps/tv/tools/extract-icons.ts`.
/// Packages resolve through apps/web so the versions match the web app.
import { join } from "node:path";
import { writeFileSync } from "node:fs";

const root = join(import.meta.dir, "../../..");
const web = join(root, "apps/web/package.json");
const out = join(import.meta.dir, "../app/src/main/res/drawable");

const resolve = (spec: string) => Bun.resolveSync(spec, web);
const { createElement } = await import(resolve("react"));
const { renderToStaticMarkup } = await import(resolve("react-dom/server"));

// drawable stem -> [Keyline export, style]
const keyline: Record<string, [string, "stroke" | "fill"]> = {
  add: ["Plus", "stroke"],
  aspect: ["AspectRatio", "stroke"],
  back: ["ArrowLeft", "stroke"],
  bookmark: ["Bookmark", "stroke"],
  check: ["Check", "stroke"],
  chevron_right: ["ChevronRight", "stroke"],
  globe: ["Globe", "stroke"],
  history: ["History", "stroke"],
  home: ["Home", "stroke"],
  library: ["LibraryBig", "stroke"],
  pause: ["Pause", "fill"],
  play: ["Play", "fill"],
  play_circle: ["CirclePlay", "fill"],
  replay: ["RotateCcw", "stroke"],
  search: ["Search", "stroke"],
  server: ["Server", "stroke"],
  settings: ["Settings", "stroke"],
  skip_next: ["SkipForward", "fill"],
  skip_previous: ["SkipBack", "fill"],
  star: ["Star", "fill"],
  subtitles: ["Captions", "stroke"],
  tune: ["SlidersHorizontal", "stroke"],
};

const stroke = await import(resolve("@keyline-icons/react"));
const fill = await import(resolve("@keyline-icons/react/fill"));

const attrs = (raw: string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const match of raw.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) result[match[1]] = match[2];
  return result;
};

const color = (value: string | undefined, fallback: string) => {
  if (!value || value === "none") return "#00000000";
  if (value === "currentColor") return "#FFFFFFFF";
  return value;
};

for (const [stem, [exported, style]] of Object.entries(keyline)) {
  const component = (style === "fill" ? fill : stroke)[exported];
  if (!component) throw new Error(`@keyline-icons/react has no ${exported}`);
  const svg = renderToStaticMarkup(createElement(component, { size: 24 }));

  const rootAttrs = attrs(svg.match(/<svg\b([^>]*)>/)?.[1] ?? "");
  const paths = [...svg.matchAll(/<path\b([^>]*)><\/path>/g)].map((match) => attrs(match[1]));
  if (paths.length === 0) throw new Error(`No paths rendered for ${exported}`);

  const lines = paths.map((path) => {
    const fillColor = color(path.fill ?? rootAttrs.fill, "none");
    const strokeColor = color(path.stroke ?? rootAttrs.stroke, "none");
    const strokeWidth = path["stroke-width"] ?? rootAttrs["stroke-width"];
    const lineCap = path["stroke-linecap"] ?? rootAttrs["stroke-linecap"];
    const lineJoin = path["stroke-linejoin"] ?? rootAttrs["stroke-linejoin"];
    const fillRule = path["fill-rule"] ?? rootAttrs["fill-rule"];
    const hasStroke = strokeColor !== "#00000000";
    const parts = [
      `android:pathData="${path.d}"`,
      `android:fillColor="${fillColor}"`,
      hasStroke ? `android:strokeColor="${strokeColor}"` : null,
      hasStroke && strokeWidth ? `android:strokeWidth="${strokeWidth}"` : null,
      hasStroke && lineCap ? `android:strokeLineCap="${lineCap}"` : null,
      hasStroke && lineJoin ? `android:strokeLineJoin="${lineJoin}"` : null,
      fillRule === "evenodd" ? `android:fillType="evenOdd"` : null,
    ].filter(Boolean);
    return `    <path ${parts.join(" ")} />`;
  });

  const xml = `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n${lines.join("\n")}\n</vector>\n`;
  writeFileSync(join(out, `ic_${stem}.xml`), xml);
}
console.log(`Wrote ${Object.keys(keyline).length} Keyline vector drawables to ${out}`);
