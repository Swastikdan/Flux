/**
 * The on-device library runtime: the `LocalLibrary` singleton wired to the
 * device file system, TMDB metadata and skip markers, its `LocalApi`, and the
 * `localRuntime` facade (restore, refresh, subtitles, attention badge).
 * Scan notifications are coalesced before they reach screens.
 */

import { Directory, File, Paths } from "expo-file-system";
import type { SubtitleTrack } from "@flux/api-client/types";
import { LocalLibrary } from "@flux/local-library/library";
import { invalidateLocalResources } from "@/core/resources/use-resource";
import { clearLocalDetailCache } from "@/core/library/title-prefetch";
import { subtitleFilenameLanguage } from "@/shared/lib/media-language";
import { connectivity } from "@/shared/lib/connectivity";
import { readChapters } from "@/core/library/chapters";
import { loadLibrary,saveLibrary,saveSerializedLibrary } from "@/core/library/library-database";
import { LocalApi } from "@/core/library/local-api";
import { deleteFile, walk } from "@/core/library/local-files";
import {
  clearTmdbRequests,
  metadata,
  searchTitles,
  tmdb,
  token,
} from "@/core/library/local-metadata";
import { markers } from "@/core/library/skip-markers";

export { displayName } from "@/core/library/local-files";
export { bundledMetadata } from "@/core/library/local-metadata";

export const localLibrary: LocalLibrary = new LocalLibrary({
  load: loadLibrary,
  save: saveLibrary,
  saveSerialized: saveSerializedLibrary,
  walk,
  metadata: (record) => metadata(record, localLibrary.metadataSettings),
  markers,
  deleteFile,
});
async function subtitleTracks(fileId: number): Promise<SubtitleTrack[]> {
  const record = localLibrary.record(fileId);
  const root = localLibrary.state.roots.find((r) => r.uri === record.root)!;
  const files = root.singleFile
    ? []
    : await walk(
        record.file.directoryUri
          ? { ...root, uri: record.file.directoryUri }
          : root,
      );
  const stem = (
    record.file.directoryUri ? record.file.name : record.file.relativePath
  ).replace(/\.[^.]+$/, "");
  return [
    ...(record.externalSubtitles || []),
    ...files
      .filter(
        (f) =>
          /\.(srt|vtt)$/i.test(f.name) &&
          (f.relativePath.replace(/\.[^.]+$/, "") === stem ||
            f.relativePath.startsWith(stem + ".")),
      )
      .map((f) => ({
        track: f.uri,
        kind: "sidecar" as const,
        title: f.name,
        language: subtitleFilenameLanguage(f.name),
      })),
  ];
}
async function chapterTracks(fileId: number) {
  const record = localLibrary.record(fileId);
  return readChapters(record.file, record.card.watch?.duration ?? null);
}
export const localApi = new LocalApi(
  localLibrary,
  (uri) => new File(uri).text(),
  subtitleTracks,
  chapterTracks,
);
// A scan announces progress many times per second's work (one `changed()` per
// hydrated record). Invalidate at most once per window, on the trailing edge,
// so screens refresh without a refetch storm that would freeze the UI.
let invalidationTimer: ReturnType<typeof setTimeout> | null = null;
let invalidatedLibraryVersion = localLibrary.version;
localLibrary.subscribe(() => {
  if (invalidationTimer != null || localLibrary.version === invalidatedLibraryVersion) return;
  invalidationTimer = setTimeout(() => {
    invalidationTimer = null;
    invalidatedLibraryVersion = localLibrary.version;
    clearLocalDetailCache();
    invalidateLocalResources();
  }, 800);
});
// Runtime subscribers (attention badge, settings, library tabs) do not need
// every record-level notification either. Coalesce them so scanning cannot
// re-render every mounted screen once per file.
const runtimeListeners = new Set<() => void>();
let runtimeTimer: ReturnType<typeof setTimeout> | null = null;
function notifyRuntime() {
  if (runtimeTimer != null) return;
  runtimeTimer = setTimeout(() => {
    runtimeTimer = null;
    for (const fn of runtimeListeners) fn();
  }, 250);
}
localLibrary.subscribe(notifyRuntime);
let restoration: Promise<void> | undefined;
let attentionCache: {
  version: number;
  count: number;
  fingerprint: string;
} | null = null;
function attentionSnapshot() {
  const version = localLibrary.version;
  if (attentionCache?.version === version) return attentionCache;
  let count = 0;
  const ids: number[] = [];
  for (const record of localLibrary.state.records) {
    if (record.card.matchStatus !== "matched" || record.metadataError) {
      count += 1;
      ids.push(record.id);
    }
  }
  const snapshot = {
    version,
    count: count + localLibrary.issues.length,
    fingerprint: `${localLibrary.issues.join("|")}::${ids.sort((a, b) => a - b).join(",")}`,
  };
  attentionCache = snapshot;
  return snapshot;
}
export const localRuntime = {
  api: localApi,
  searchTitles: (query: string, kind: "movies" | "tv") =>
    searchTitles(query, kind, localLibrary.metadataSettings),
  needsSetup: () => localLibrary.state.roots.length === 0,
  restore() {
    return restoration ??= (async () => {
      await localLibrary.restore();
      await connectivity.start();
      let previous = connectivity.getSnapshot();
      connectivity.subscribe(() => {
        const current = connectivity.getSnapshot();
        const reconnect = previous !== true && current === true;
        previous = current;
        if (reconnect) {
          clearTmdbRequests();
          void localLibrary.scan().catch(() => {});
        }
      });
    })().catch((error) => {
      restoration = undefined;
      throw error;
    });
  },
  async refresh() {
    await connectivity.refresh();
    clearTmdbRequests();
    await localLibrary.scan();
  },
  clearMetadataCache() {
    clearTmdbRequests();
  },
  async refreshMetadata() {
    clearTmdbRequests();
    await localLibrary.refreshMetadata();
  },
  async testMetadata() {
    const key = await token();
    if (!key) throw new Error("TMDB is not configured in this build.");
    clearTmdbRequests();
    await tmdb("/configuration", key);
  },
  async saveSubtitle(fileId: number, name: string, language: string, text: string): Promise<SubtitleTrack> {
    const directory = new Directory(Paths.document, "external-subtitles");
    directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, `${fileId}-online-${Date.now()}.srt`);
    file.create();
    try {
      file.write(text);
      const track: SubtitleTrack = { track: file.uri, kind: "sidecar", title: name, language };
      await localLibrary.addSubtitle(fileId, track);
      return track;
    } catch (error) {
      file.delete();
      throw error;
    }
  },
  async pickSubtitle(fileId: number): Promise<SubtitleTrack | null> {
    const picked = await File.pickFileAsync({});
    if (picked.canceled) return null;
    const file = picked.result;
    if (!/\.(srt|vtt)$/i.test(file.name))
      throw new Error("Choose an SRT or VTT subtitle file.");
    const directory = new Directory(Paths.document, "external-subtitles");
    directory.create({ intermediates: true, idempotent: true });
    const destination = new File(
      directory,
      `${fileId}-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
    );
    await file.copy(destination);
    const track: SubtitleTrack = {
      track: destination.uri,
      kind: "sidecar",
      title: file.name,
      language: subtitleFilenameLanguage(file.name),
    };
    await localLibrary.addSubtitle(fileId, track);
    return track;
  },
  getAttentionCount: () => attentionSnapshot().count,
  getAttentionFingerprint: () => attentionSnapshot().fingerprint,
  subscribe: (fn: () => void) => {
    runtimeListeners.add(fn);
    return () => {
      runtimeListeners.delete(fn);
    };
  },
};
