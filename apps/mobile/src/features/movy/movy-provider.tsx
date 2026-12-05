/**
 * Movy download context: saved provider accounts and quota, the persisted
 * download queue, and actions to request, pause, resume, retry and remove
 * downloads. Request/rotation logic lives in `lib/download-request`.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState, PermissionsAndroid, Platform } from "react-native";
import { useClient } from "@/core/client/client-provider";
import { useMovyAccounts } from "@/features/movy/hooks/use-movy-accounts";
import type { MovyDownloadOptions } from "@/features/movy/lib/api";
import { activeAccount, loadAccounts, quotaLabel } from "@/features/movy/lib/account";
import {
  downloadRecord,
  errorMessage,
  requestDownload,
  type DownloadMeta,
} from "@/features/movy/lib/download-request";
import {
  cacheUrl,
  configureDownloads,
  downloadUrlKey,
  downloadsStore,
  findDownload,
  loadDownloads,
  loadUrlCache,
  pauseDownload,
  replaceDownloads,
  resumeDownload,
  retryDownload,
  startQueue,
  cancelDownload,
} from "@/features/movy/lib/downloads";
import { initDownloadManager, syncNativeDownloads } from "@/features/movy/lib/native-download-sync";
import { localCopy } from "@/features/movy/lib/library-import";
import {
  MovyError,
  type MovyAccountRecord,
  type MovyDownloadRecord,
  type MovyQualityOption,
  type MovyTitleRef,
} from "@/features/movy/lib/types";

interface MovyContext {
  ready: boolean;
  busy: boolean;
  error: string | null;
  accounts: MovyAccountRecord[];
  active: MovyAccountRecord | null;
  downloads: MovyDownloadRecord[];
  createAccount(): Promise<MovyAccountRecord>;
  signIn(username: string, password: string): Promise<MovyAccountRecord>;
  removeAccount(username: string): Promise<void>;
  selectAccount(username: string): Promise<void>;
  refreshQuota(ref?: MovyTitleRef | null): Promise<void>;
  loadOptions(ref: MovyTitleRef): Promise<MovyDownloadOptions>;
  download(
    ref: MovyTitleRef,
    option: MovyQualityOption,
    meta: DownloadMeta,
  ): Promise<MovyDownloadRecord>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  findDownload(
    mediaType: MovyTitleRef["mediaType"],
    tmdbId: number,
    season?: number | null,
    episode?: number | null,
  ): MovyDownloadRecord | undefined;
  clearError(): void;
}

const Context = createContext<MovyContext | null>(null);

export function MovyProvider({ children }: React.PropsWithChildren) {
  const { preferences } = useClient();
  const downloads = useSyncExternalStore(
    downloadsStore.subscribe,
    downloadsStore.get,
    downloadsStore.get,
  );
  const [ready, setReady] = useState(false);
  const {
    busy,
    setBusy,
    error,
    setError,
    accounts,
    active,
    accountsRef,
    activeRef,
    applyAccounts,
    createAccount,
    signIn,
    deleteAccount,
    selectAccount,
    refreshQuota,
    loadOptions,
  } = useMovyAccounts();

  useEffect(() => {
    configureDownloads({
      background: preferences.movyBackgroundDownloads,
      multiStream: preferences.movyMultiStream,
      wifiOnly: preferences.movyWifiOnly,
    });
  }, [
    preferences.movyBackgroundDownloads,
    preferences.movyMultiStream,
    preferences.movyWifiOnly,
  ]);

  useEffect(() => {
    let live = true;
    initDownloadManager();
    void Promise.all([loadAccounts(), loadDownloads(), loadUrlCache()])
      .then(async ([loadedAccounts]) => {
        if (!live) return;
        applyAccounts(loadedAccounts, (await activeAccount(loadedAccounts))?.username);
        setReady(true);
        await syncNativeDownloads();
        await startQueue();
      })
      .catch((cause) => {
        if (live) {
          setError(errorMessage(cause));
          setReady(true);
        }
      });
    return () => {
      live = false;
    };
  }, [applyAccounts, setError]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void syncNativeDownloads();
        void startQueue();
      }
    });
    return () => subscription.remove();
  }, []);

  const download = useCallback(
    async (
      ref: MovyTitleRef,
      option: MovyQualityOption,
      meta: DownloadMeta,
    ) => {
      setBusy(true);
      setError(null);
      try {
        const existing = findDownload(
          ref.mediaType,
          ref.tmdbId,
          ref.season,
          ref.episode,
        );
        if (existing && existing.status !== "failed") return existing;
        if (
          localCopy({
            tmdbId: ref.tmdbId,
            mediaType: ref.mediaType,
            season: ref.season ?? null,
            episode: ref.episode ?? null,
          })
        ) {
          throw new Error("This title is already in your library.");
        }

        if (
          Platform.OS === "android" &&
          Number(Platform.Version) >= 33 &&
          preferences.movyNotifications
        ) {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          ).catch(() => {});
        }

        const account = activeRef.current;
        if (!account) {
          throw new MovyError(
            "auth",
            "Create or sign in to a download account first.",
          );
        }
        const granted = await requestDownload(ref, option.quality, account, {
          accounts: () => accountsRef.current,
          apply: applyAccounts,
          autoCreate: preferences.movyAutoCreateAccount,
          accountCap: preferences.movyAccountCap,
        });
        const reply = granted.reply;
        const record = downloadRecord(
          ref,
          option,
          meta,
          reply,
          granted.account.username,
        );
        cacheUrl(
          downloadUrlKey(record),
          {
            url: reply.url,
            filename: reply.filename,
            quality: record.quality,
          },
          reply.resetAt ?? null,
        );
        const next = [
          record,
          ...downloadsStore
            .get()
            .filter((entry) => entry.id !== record.id),
        ];
        await replaceDownloads(next);
        void refreshQuota(ref);
        void startQueue();
        return record;
      } catch (cause) {
        const message = errorMessage(cause);
        setError(message);
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [
      accountsRef,
      activeRef,
      applyAccounts,
      preferences.movyAccountCap,
      preferences.movyAutoCreateAccount,
      preferences.movyNotifications,
      refreshQuota,
      setBusy,
      setError,
    ],
  );

  const pause = useCallback(async (id: string) => {
    await pauseDownload(id);
  }, []);
  const resume = useCallback(async (id: string) => {
    await resumeDownload(id);
  }, []);
  const retry = useCallback(async (id: string) => {
    await retryDownload(id);
  }, []);
  const remove = useCallback(async (id: string) => {
    await cancelDownload(id);
  }, []);

  const value = useMemo<MovyContext>(
    () => ({
      ready,
      busy,
      error,
      accounts,
      active,
      downloads,
      createAccount,
      signIn,
      removeAccount: deleteAccount,
      selectAccount,
      refreshQuota,
      loadOptions,
      download,
      pause,
      resume,
      retry,
      remove,
      findDownload,
      clearError: () => setError(null),
    }),
    [
      ready,
      busy,
      error,
      accounts,
      active,
      downloads,
      createAccount,
      signIn,
      deleteAccount,
      selectAccount,
      refreshQuota,
      loadOptions,
      download,
      pause,
      resume,
      retry,
      remove,
      setError,
    ],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useMovy() {
  const value = useContext(Context);
  if (!value) throw new Error("MovyProvider is missing");
  return value;
}

export { quotaLabel };
export type { DownloadMeta };
