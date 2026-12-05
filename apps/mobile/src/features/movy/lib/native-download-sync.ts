/**
 * Bridges the native background download service to the record store:
 * live progress/state listeners, and a reconciliation pass that adopts
 * results and repairs records after the app was closed or killed.
 */

import { downloadsStore, findDownloadById, patchDownload, removeDownload } from "@/features/movy/lib/download-records";
import { finish, isForegroundDownload, startQueue, waitingForWifi } from "@/features/movy/lib/downloads";
import { nativeDownloads } from "@/features/movy/lib/native-downloads";
import type {
  NativeDownloadProgress,
  NativeDownloadResult,
  NativeDownloadState,
} from "@/features/movy/lib/types";

let nativeListenersInstalled = false;

/** Subscribe once to native progress, completion, state and failure events. */
export function initDownloadManager() {
  if (!nativeDownloads || nativeListenersInstalled) return;
  nativeListenersInstalled = true;
  nativeDownloads.addListener("onProgress", (event: NativeDownloadProgress) => {
    const record = findDownloadById(event.id);
    if (!record) return;
    void patchDownload(
      event.id,
      {
        bytes: event.bytes,
        expectedBytes: event.expectedBytes ?? record.expectedBytes,
        progress: Math.min(0.999, event.progress),
      },
      false,
    );
  });
  nativeDownloads.addListener("onCompleted", (event: NativeDownloadResult) => {
    const record = findDownloadById(event.id);
    if (!record) return;
    void (async () => {
      await finish(record, { fileUri: event.fileUri, bytes: event.bytes });
      await nativeDownloads?.clearCompleted(event.id).catch(() => {});
    })();
  });
  nativeDownloads.addListener("onState", (event) => {
    const record = findDownloadById(event.id);
    if (!record || record.status === "completed") return;
    if (event.status === "cancelled") {
      void removeDownload(event.id).then(() => startQueue());
      return;
    }
    if (record.status === event.status) return;
    void patchDownload(event.id, { status: event.status, error: null });
  });
  nativeDownloads.addListener("onFailed", (event: { id: string; error: string }) => {
    const record = findDownloadById(event.id);
    if (!record || record.status === "completed") return;
    const waiting = waitingForWifi(event.error);
    void patchDownload(event.id, {
      status: waiting ? "paused" : "failed",
      error: event.error,
    });
    if (!waiting) void startQueue();
  });
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

/** Reconcile records with the native service; re-polls every 20s while a job runs. */
export async function syncNativeDownloads() {
  if (!nativeDownloads) return;
  try {
    const states: NativeDownloadState[] = await nativeDownloads.state();
    if (
      states.some((state) => state.status === "downloading") &&
      !syncTimer
    ) {
      syncTimer = setTimeout(() => {
        syncTimer = null;
        void syncNativeDownloads();
      }, 20_000);
    }
    for (const state of states) {
      const record = findDownloadById(state.id);
      if (!record || record.status === "completed") continue;
      if (state.status === "completed") continue;
      if (state.status === "cancelled") {
        // Cancelled from the notification while the app was closed.
        await removeDownload(state.id);
        continue;
      }
      const stale =
        state.status === "downloading" &&
        (!state.updatedAt || Date.now() - state.updatedAt > 15_000);
      const wifiWait = waitingForWifi(state.error ?? "");
      await patchDownload(state.id, {
        status:
          stale || wifiWait
            ? "paused"
            : state.status === "paused"
              ? "paused"
              : state.status === "failed"
                ? "failed"
                : "downloading",
        bytes: state.bytes,
        expectedBytes: state.expectedBytes ?? record.expectedBytes,
        progress: Math.min(0.999, state.progress),
        error: stale
          ? "The background download was interrupted. Resume it to continue."
          : state.error || null,
      });
    }
    // A record the app still shows as downloading, but which the service no
    // longer runs (process killed, cancelled elsewhere), must stop spinning.
    for (const record of downloadsStore.get()) {
      if (record.status !== "downloading") continue;
      if (states.some((state) => state.id === record.id)) continue;
      if (isForegroundDownload(record.id)) continue;
      await patchDownload(record.id, {
        status: "paused",
        error: "The download stopped. Resume it to continue.",
      });
    }
    const completed = await nativeDownloads.completed();
    for (const result of completed) {
      const record = findDownloadById(result.id);
      if (!record) continue;
      await finish(record, { fileUri: result.fileUri, bytes: result.bytes });
      await nativeDownloads.clearCompleted(result.id).catch(() => {});
    }
  } catch {
    // The native service is optional; the foreground path still works.
  }
}
