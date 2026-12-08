/// Copies the Keyline icon set into the GPUI app as SVG files.
///
/// The web app and this app share one icon language: every glyph comes from
/// `@keyline-icons/react`, with the rounded (default) corners. Player
/// transport controls use the filled cut so they read at small sizes, while
/// everything else uses the stroke cut.
///
/// Run from the repository root: `bun apps/macos/tools/extract-icons.ts`.
/// Packages resolve through apps/web so the versions match the web app.
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

const root = join(import.meta.dir, "../../..");
const web = join(root, "apps/web/package.json");
const out = join(import.meta.dir, "../assets/icons");
mkdirSync(out, { recursive: true });

const resolve = (spec: string) => Bun.resolveSync(spec, web);
const { createElement } = await import(resolve("react"));
const { renderToStaticMarkup } = await import(resolve("react-dom/server"));

// GPUI draws an SVG as a single-colour mask tinted by `text_color`, so the
// colour itself only needs to be opaque.
const opaque = (svg: string) => svg.replaceAll("currentColor", "#fff");

// asset stem -> [Keyline export, style]
const keyline: Record<string, [string, "stroke" | "fill"]> = {
  "arrow-left": ["ArrowLeft", "stroke"],
  "arrow-right": ["ArrowRight", "stroke"],
  "arrow-up-down": ["ArrowUpDown", "stroke"],
  audio: ["AudioLines", "stroke"],
  "audio-lines": ["AudioLines", "stroke"],
  back: ["RotateCcw", "stroke"],
  bookmark: ["Bookmark", "stroke"],
  captions: ["Captions", "stroke"],
  chapters: ["ListVideo", "stroke"],
  check: ["Check", "stroke"],
  "chevron-down": ["ChevronDown", "stroke"],
  "chevron-left": ["ChevronLeft", "stroke"],
  "chevron-right": ["ChevronRight", "stroke"],
  circle: ["Circle", "stroke"],
  "circle-check": ["CircleCheck", "stroke"],
  clock: ["Clock3", "stroke"],
  close: ["X", "stroke"],
  cog: ["Cog", "stroke"],
  drama: ["MaskTheater", "stroke"],
  ellipsis: ["MoreHorizontal", "stroke"],
  eye: ["Eye", "stroke"],
  "eye-off": ["EyeOff", "stroke"],
  film: ["Film", "stroke"],
  folder: ["Folder", "stroke"],
  "folder-heart": ["Layers", "stroke"],
  "folder-plus": ["FolderPlus", "stroke"],
  forward: ["RotateCw", "stroke"],
  fullscreen: ["Fullscreen", "stroke"],
  "fullscreen-exit": ["FullscreenExit", "stroke"],
  heart: ["Heart", "stroke"],
  home: ["Home", "stroke"],
  layers: ["Layers", "stroke"],
  library: ["LibraryBig", "stroke"],
  list: ["List", "stroke"],
  minus: ["Minus", "stroke"],
  monitor: ["Monitor", "stroke"],
  moon: ["Moon", "stroke"],
  more: ["MoreVertical", "stroke"],
  mute: ["VolumeOff", "stroke"],
  palette: ["Palette", "stroke"],
  pause: ["Pause", "fill"],
  pip: ["PictureInPicture", "stroke"],
  play: ["Play", "fill"],
  "play-outline": ["Play", "stroke"],
  plus: ["Plus", "stroke"],
  refresh: ["RefreshCw", "stroke"],
  restart: ["RotateCcw", "stroke"],
  search: ["Search", "stroke"],
  seek: ["RotateCw", "stroke"],
  server: ["Server", "stroke"],
  settings: ["Settings", "stroke"],
  shield: ["Shield", "stroke"],
  "skip-forward": ["SkipForward", "stroke"],
  smile: ["FaceSmile", "stroke"],
  speed: ["Gauge", "stroke"],
  spinner: ["LoaderCircle", "stroke"],
  star: ["Star", "stroke"],
  subtitles: ["CaptionsOff", "stroke"],
  "subtitles-on": ["Captions", "stroke"],
  sun: ["Sun", "stroke"],
  swords: ["Swords", "stroke"],
  trash: ["Bin2", "stroke"],
  "trending-up": ["TrendingUp", "stroke"],
  tv: ["Tv", "stroke"],
  volume: ["Volume", "stroke"],
  "volume-low": ["VolumeLow", "stroke"],
  "wand-sparkles": ["WandSparkles", "stroke"],
};

const stroke = await import(resolve("@keyline-icons/react"));
const fill = await import(resolve("@keyline-icons/react/fill"));

for (const [stem, [exported, style]] of Object.entries(keyline)) {
  const component = (style === "fill" ? fill : stroke)[exported];
  if (!component) throw new Error(`@keyline-icons/react has no ${exported}`);
  const svg = opaque(renderToStaticMarkup(createElement(component, { size: 24 })));
  writeFileSync(join(out, `${stem}.svg`), svg);
}
console.log(`Wrote ${Object.keys(keyline).length} Keyline icons to ${out}`);
