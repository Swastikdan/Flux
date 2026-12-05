/**
 * The Movy download engine: queues records one at a time, runs each through
 * the native background service when available (else an in-app
 * `DownloadTask`), and imports finished files into the local library.
 *
 * Records live in `download-records`, signed URLs in `download-urls`; both
 * are re-exported here so callers keep a single entry point.
 */

import NetInfo from "@react-native-community/netinfo";
import {
  DownloadTask,
  File,
  type DownloadPauseState,
  type DownloadProgress,
} from "expo-file-system";
import {
  downloadsStore,
  findDownloadById,
  patchDownload,
  removeDownload,
} from "@/features/movy/lib/download-records";
import { downloadUrlKey, forgetUrl } from "@/features/movy/lib/download-urls";
import { importCompletedDownload, incompleteRoot } from "@/features/movy/lib/library-import";
import {
  nativeDownloads,
  type NativeDownloadJob,
} from "@/features/movy/lib/native-downloads";
import type { MovyDownloadRecord } from "@/features/movy/lib/types";

export {
  downloadsStore,
  findDownload,
  findDownloadById,
  loadDownloads,
  patchDownload,
  removeDownload,
  replaceDownloads,
} from "@/features/movy/lib/download-records";
export {
  cacheUrl,
  cachedUrl,
  clearUrlCache,
  downloadUrlKey,
  loadUrlCache,
  type CachedUrl,
} from "@/features/movy/lib/download-urls";

export interface DownloadRuntime {
  background: boolean;
  multiStream: boolean;
  wifiOnly: boolean;
}

let runtime: DownloadRuntime = {
  background: true,
  multiStream: true,
  wifiOnly: true,
};

export function configureDownloads(next: Partial<DownloadRuntime>) {
  runtime = { ...runtime, ...next };
}

export function tempFileFor(record: MovyDownloadRecord) {
  const filename = `${record.id.replace(/[^a-zA-Z0-9._-]/g, "-")}.part`;
  return new File(incompleteRoot(), filename);
}

const foreground = new Map<string, DownloadTask>();
const finishing = new Set<string>();

/** Whether an in-app (non-native) download task is running for `id`. */
export function isForegroundDownload(id: string) {
  return foreground.has(id);
}
/** True for errors that mean "paused until an unmetered connection returns". */
export const waitingForWifi = (message: string) => /wi-?fi|connect to wi/i.test(message);

function failMissingLink(id: string) {
  return patchDownload(id, {
    status: "failed",
    error: "The download link is missing. Try again from the title.",
  });
}

/** Pause a download that waits for Wi-Fi; fail any other and start the next. */
async function pauseOrFail(id: string, message: string) {
  const waiting = waitingForWifi(message);
  await patchDownload(id, {
    status: waiting ? "paused" : "failed",
    error: message,
  });
  if (!waiting) void startQueue();
}

function progressPatch(
  record: MovyDownloadRecord,
  bytes: number,
  expectedBytes: number | null,
) {
  const total = expectedBytes ?? record.expectedBytes;
  const progress = total && total > 0 ? Math.min(0.999, bytes / total) : 0;
  return { bytes, progress };
}

function updateFromForeground(record: MovyDownloadRecord, event: DownloadProgress) {
  const expected = event.totalBytes > 0 ? event.totalBytes : record.expectedBytes;
  void patchDownload(
    record.id,
    {
      ...progressPatch(record, event.bytesWritten, expected),
      expectedBytes: expected,
    },
    false,
  );
}

/** Verify and import a finished file into the library, then start the next queued download. */
export async function finish(record: MovyDownloadRecord, result: { fileUri: string; bytes: number }) {
  if (record.status === "completed" || finishing.has(record.id)) return;
  finishing.add(record.id);
  await patchDownload(record.id, {
    status: "verifying",
    bytes: result.bytes,
    progress: 1,
    error: null,
  });
  try {
    // The provider's size label is rounded; the final byte count is exact.
    const imported = await importCompletedDownload(
      { ...record, expectedBytes: result.bytes },
      new File(result.fileUri),
    );
    await patchDownload(record.id, {
      status: "completed",
      progress: 1,
      completedAt: Date.now(),
      libraryUri: imported.uri,
      libraryFileId: imported.fileId,
      error: null,
    });
    // A completed file no longer needs its signed URL.
    forgetUrl(downloadUrlKey(record));
  } catch (error) {
    await patchDownload(record.id, {
      status: "failed",
      error: error instanceof Error ? error.message : "Could not add the download to the library.",
    });
  } finally {
    finishing.delete(record.id);
    void startQueue();
  }
}

async function runForeground(record: MovyDownloadRecord) {
  if (runtime.wifiOnly) {
    const state = await NetInfo.fetch();
    // Like the native check: any unmetered connection (including a VPN over
    // Wi-Fi) counts; only mobile data is refused.
    const unmetered =
      state.type === "wifi" ||
      state.type === "ethernet" ||
      (state.type !== "cellular" && state.details?.isConnectionExpensive === false);
    if (!state.isConnected || !unmetered) {
      throw new Error("Connect to Wi-Fi and retry the download.");
    }
  }
  if (!record.url) {
    await failMissingLink(record.id);
    return;
  }
  const file = tempFileFor(record);
  if (!record.resumeData) {
    file.create({ intermediates: true, overwrite: true });
  }
  const options = {
    onProgress: (event: DownloadProgress) => updateFromForeground(record, event),
  };
  let task: DownloadTask;
  try {
    task = record.resumeData
      ? DownloadTask.fromSavable(
          JSON.parse(record.resumeData) as DownloadPauseState,
          options,
        )
      : new DownloadTask(record.url, file, options);
  } catch (error) {
    await patchDownload(record.id, {
      status: "failed",
      error: error instanceof Error ? error.message : "Could not start the download.",
    });
    return;
  }
  foreground.set(record.id, task);
  await patchDownload(record.id, {
    status: "downloading",
    error: null,
    strategy: "resume",
  });
  try {
    const completed = record.resumeData
      ? await task.resumeAsync()
      : await task.downloadAsync();
    foreground.delete(record.id);
    if (!completed) return; // paused
    const info = completed.info();
    await finish(record, {
      fileUri: completed.uri,
      bytes: info.size ?? completed.size,
    });
  } catch (error) {
    foreground.delete(record.id);
    await pauseOrFail(
      record.id,
      error instanceof Error ? error.message : "The download failed.",
    );
  }
}

async function startRecord(record: MovyDownloadRecord) {
  if (!record.url) {
    await failMissingLink(record.id);
    return;
  }
  if (runtime.background && nativeDownloads) {
    const file = tempFileFor(record);
    const job: NativeDownloadJob = {
      id: record.id,
      url: record.url,
      destination: file.uri,
      expectedBytes: record.expectedBytes,
      etag: record.etag,
      title: record.title,
      display: record.display,
      accountUsername: record.accountUsername,
      multiStream: runtime.multiStream,
      wifiOnly: runtime.wifiOnly,
    };
    await patchDownload(record.id, {
      status: "downloading",
      error: null,
      strategy: runtime.multiStream ? "multi" : "resume",
    });
    try {
      await nativeDownloads.start(JSON.stringify(job));
    } catch (error) {
      await patchDownload(record.id, {
        status: "failed",
        error:
          error instanceof Error
            ? error.message
            : "Could not start the background download.",
      });
    }
    return;
  }
  try {
    await runForeground(record);
  } catch (error) {
    await pauseOrFail(
      record.id,
      error instanceof Error ? error.message : "The download could not start.",
    );
  }
}

export async function startQueue() {
  const records = downloadsStore.get();
  if (
    records.some(
      (record) =>
        record.status === "downloading" || record.status === "verifying",
    )
  )
    return;
  const next = records
    .filter((record) => record.status === "queued")
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (!next) return;
  await startRecord(next);
}

export async function pauseDownload(id: string) {
  const record = findDownloadById(id);
  if (!record) return;
  if (nativeDownloads && runtime.background) {
    // Only the running job lives in the service; a queued one just stops here.
    if (record.status === "downloading") {
      await nativeDownloads.pause(id).catch(() => {});
    }
  } else {
    const task = foreground.get(id);
    if (task) {
      await task.pauseAsync().catch(() => {});
      try {
        const saved = task.savable();
        await patchDownload(id, {
          resumeData: JSON.stringify(saved),
          status: "paused",
        });
      } catch {
        await patchDownload(id, { status: "paused" });
      }
      foreground.delete(id);
    }
  }
  await patchDownload(id, { status: "paused" });
}

export async function resumeDownload(id: string) {
  const record = findDownloadById(id);
  if (!record) return;
  // Re-enter through the queue. `startRecord` starts the native job with the
  // same id and the native service resumes its persisted chunks/file.
  await patchDownload(id, { status: "queued", error: null });
  await startQueue();
}

export async function cancelDownload(id: string, deleteFile = true) {
  const record = findDownloadById(id);
  if (!record) return;
  if (nativeDownloads && runtime.background && (record.status === "downloading" || record.status === "paused")) {
    await nativeDownloads.cancel(id).catch(() => {});
  }
  foreground.get(id)?.cancel();
  foreground.delete(id);
  if (deleteFile) {
    try {
      const file = tempFileFor(record);
      if (file.exists) file.delete();
    } catch {
      // The import or a previous cancel may already have moved it.
    }
  }
  await removeDownload(id);
}

export async function retryDownload(id: string) {
  const record = findDownloadById(id);
  if (!record) return;
  const file = tempFileFor(record);
  try {
    if (file.exists) file.delete();
  } catch {
    // Keep the record; the next attempt can start clean.
  }
  await patchDownload(id, {
    status: "queued",
    bytes: 0,
    progress: 0,
    resumeData: null,
    chunks: null,
    error: null,
  });
  await startQueue();
}
