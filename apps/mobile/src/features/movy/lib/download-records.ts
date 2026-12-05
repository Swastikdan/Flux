/**
 * The persisted list of Movy download records: an observable store mirrored
 * to AsyncStorage with serialized writes, plus lookups and patches.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { File } from "expo-file-system";
import { createStore } from "@/features/remote/lib/remote-state";
import type { MovyDownloadRecord } from "@/features/movy/lib/types";

const DOWNLOADS_KEY = "flux.movy.downloads";

export const downloadsStore = createStore<MovyDownloadRecord[]>([]);

let writes: Promise<void> = Promise.resolve();
function persist(records: MovyDownloadRecord[]) {
  downloadsStore.set(records);
  writes = writes
    .catch(() => {})
    .then(() => AsyncStorage.setItem(DOWNLOADS_KEY, JSON.stringify(records)))
    .catch(() => {});
  return writes;
}

/**
 * Restore saved records. Completed records whose library file is gone are
 * dropped, and downloads interrupted mid-flight come back paused.
 */
export async function loadDownloads(): Promise<MovyDownloadRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(DOWNLOADS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const valid = Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is MovyDownloadRecord =>
            Boolean(entry) &&
            typeof entry === "object" &&
            typeof (entry as MovyDownloadRecord).id === "string" &&
            typeof (entry as MovyDownloadRecord).tmdbId === "number",
        )
      : [];
    const repaired = valid
      // A "completed" record is only true while its library file exists; a
      // file deleted elsewhere (or an import that never landed) must not keep
      // the title marked as downloaded.
      .filter((entry) => entry.status !== "completed" || fileExists(entry.libraryUri))
      .map((entry) =>
      entry.status === "downloading" || entry.status === "verifying"
        ? {
            ...entry,
            status: "paused" as const,
            error: "The download was interrupted. Resume it to continue.",
          }
        : entry,
    );
    downloadsStore.set(repaired);
    if (repaired.length !== valid.length) void persist(repaired);
    return repaired;
  } catch {
    downloadsStore.set([]);
    return [];
  }
}

function fileExists(uri: string | null) {
  if (!uri) return false;
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

export async function replaceDownloads(records: MovyDownloadRecord[]) {
  await persist(records);
}

/** Merge `patch` into a record; `persistChange: false` updates memory only. */
export async function patchDownload(
  id: string,
  patch: Partial<MovyDownloadRecord>,
  persistChange = true,
) {
  const next = downloadsStore.get().map((record) =>
    record.id === id ? { ...record, ...patch } : record,
  );
  if (persistChange) await persist(next);
  else downloadsStore.set(next);
}

export async function removeDownload(id: string) {
  const next = downloadsStore.get().filter((record) => record.id !== id);
  await persist(next);
}

/** The newest record for a movie or episode. */
export function findDownload(
  mediaType: MovyDownloadRecord["mediaType"],
  tmdbId: number,
  season?: number | null,
  episode?: number | null,
) {
  return downloadsStore
    .get()
    .filter(
      (record) =>
        record.mediaType === mediaType &&
        record.tmdbId === tmdbId &&
        (record.season ?? null) === (season ?? null) &&
        (record.episode ?? null) === (episode ?? null),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];
}

export function findDownloadById(id: string) {
  return downloadsStore.get().find((record) => record.id === id);
}
