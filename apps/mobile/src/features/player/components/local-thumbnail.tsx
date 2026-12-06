import { useLayoutEffect, useEffect, useRef, useState } from "react";
import type { Trickplay } from "@flux/api-client/types";
import { Directory, File, Paths } from "expo-file-system";
import { deleteAsync, getInfoAsync, readDirectoryAsync } from "expo-file-system/legacy";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import type { VideoPlayer } from "expo-video";
import { View } from "react-native";
import { useClient } from "@/core/client/client-provider";
// Only visited timestamps are decoded. JPEGs survive app restarts in private storage.
const directory = new Directory(Paths.document, "trickplay");
const pending = new Map<string, Promise<string>>();
let queue = Promise.resolve();
let pruning = false;
let lastPrune = 0;
let latestPreview: string | undefined;
const PREVIEW_BUDGET = 50 * 1024 * 1024;

function schedulePrune() {
  if (pruning) return;
  pruning = true;
  const delay = Math.max(10_000, lastPrune + 60_000 - Date.now());
  setTimeout(() => {
    void prunePreviews().catch(() => {}).finally(() => {
      pruning = false;
      lastPrune = Date.now();
    });
  }, delay);
}

async function prunePreviews() {
  const names = (await readDirectoryAsync(directory.uri)).filter((name) => name.endsWith(".jpg"));
  const images: { uri: string; size: number; modified: number }[] = [];
  let total = 0;
  for (let index = 0; index < names.length; index += 16) {
    const stats = await Promise.all(names.slice(index, index + 16).map(async (name) => {
      const uri = new File(directory, name).uri;
      const info = await getInfoAsync(uri);
      return info.exists && !info.isDirectory
        ? { uri, size: info.size, modified: info.modificationTime }
        : null;
    }));
    for (const image of stats) {
      if (!image) continue;
      images.push(image);
      total += image.size;
    }
  }
  if (total <= PREVIEW_BUDGET) return;
  for (const image of images.sort((a, b) => a.modified - b.modified)) {
    if (total <= PREVIEW_BUDGET) break;
    if (image.uri === latestPreview || pending.has(image.uri)) continue;
    await deleteAsync(image.uri, { idempotent: true });
    total -= image.size;
  }
}

async function preview(
  player: VideoPlayer,
  second: number,
  sourceVersion: string,
): Promise<string> {
  const prefix = `${sourceVersion}-`;
  directory.create({ intermediates: true, idempotent: true });
  const destination = new File(directory, `${prefix}${second}.jpg`);
  latestPreview = destination.uri;
  if (destination.exists && destination.size) return destination.uri;
  const existing = pending.get(destination.uri);
  if (existing) return existing;
  const job = queue.then(async () => {
    if (destination.exists && destination.size) return destination.uri;
    const thumbnails = await player.generateThumbnailsAsync(second, {
      maxWidth: 240,
      maxHeight: 136,
    });
    const thumbnail = thumbnails[0];
    if (!thumbnail) throw new Error("Preview unavailable");
    const context = ImageManipulator.manipulate(thumbnail);
    let rendered: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
    try {
      rendered = await context.renderAsync();
      const result = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.75,
      });
      await new File(result.uri).move(destination, { overwrite: true });
      schedulePrune();
      return destination.uri;
    } finally {
      rendered?.release();
      context.release();
      for (const image of thumbnails) image.release();
    }
  });
  pending.set(destination.uri, job);
  queue = job.then(
    () => {},
    () => {},
  );
  void job.finally(() => pending.delete(destination.uri)).catch(() => {});
  return job;
}
/** Server sprite-sheet cell for `time`, when the file has finished trickplay. */
function spriteCell(trickplay: Trickplay | undefined, time: number) {
  const sprites = trickplay?.sprites;
  if (!trickplay?.ready || !sprites?.length || !(trickplay.interval > 0))
    return null;
  const columns = trickplay.columns ?? 10;
  const rows = trickplay.rows ?? 10;
  const perSheet = trickplay.framesPerSheet ?? columns * rows;
  const last = Math.max(0, (trickplay.frameCount ?? sprites.length * perSheet) - 1);
  const index = Math.min(last, Math.max(0, Math.floor(time / trickplay.interval)));
  const sheet = sprites[Math.floor(index / perSheet)];
  if (!sheet) return null;
  const cell = index % perSheet;
  return { sheet, columns, rows, column: cell % columns, row: Math.floor(cell / columns) };
}

export function LocalThumbnail({
  player,
  time,
  fileId,
  trickplay,
  width = 120,
  height = 68,
}: {
  player: VideoPlayer;
  time: number;
  fileId: number;
  /** Server sprites: shown instantly while (or instead of) local decoding. */
  trickplay?: Trickplay;
  width?: number;
  height?: number;
}) {
  const { api } = useClient();
  const sourceVersion = api.fileVersion(fileId);
  const [local, setLocal] = useState<{ uri: string; second: number } | null>(null);
  const wanted = useRef(0);
  const busy = useRef(false);
  const alive = useRef(true);
  const second = Math.floor(Math.max(0, time) / 2) * 2;
  useLayoutEffect(() => { wanted.current = second; }, [second]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    // Throttle by completion rather than debouncing every pointer move. Continuous
    // dragging must still produce images, and only the latest target is queued.
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      let previous = -1;
      while (alive.current && previous !== wanted.current) {
        const target = wanted.current;
        previous = target;
        try {
          const image = await preview(player, target, sourceVersion);
          if (alive.current) setLocal({ uri: image, second: target });
        } catch {
          /* Fall back to the sprite (or the last frame) if this timestamp cannot decode. */
        }
      }
    })().finally(() => {
      busy.current = false;
    });
  }, [player, second, sourceVersion]);
  const cell = spriteCell(trickplay, time);
  const spriteSource = cell ? api.image(cell.sheet) : undefined;
  // A decoded frame wins only while it is near the scrub target; otherwise the
  // sprite keeps the preview moving with the finger instead of freezing.
  const tolerance = Math.max(4, trickplay?.interval ?? 0);
  const localFresh = local && Math.abs(local.second - time) <= tolerance;
  const uri = localFresh || !spriteSource ? local?.uri : null;
  if (!uri && !(cell && spriteSource)) return null;
  return (
    <View
      className="overflow-hidden rounded-[10px] border-[1.5px] border-white/40 bg-black"
      style={{ width, height }}
    >
      {uri ? (
        <Image
          source={uri}
          style={{ width: "100%", height: "100%" }}
          contentFit="contain"
        />
      ) : cell && spriteSource ? (
        <Image
          source={spriteSource}
          cachePolicy="memory-disk"
          style={{
            position: "absolute",
            width: width * cell.columns,
            height: height * cell.rows,
            left: -cell.column * width,
            top: -cell.row * height,
          }}
          contentFit="fill"
        />
      ) : null}
    </View>
  );
}
