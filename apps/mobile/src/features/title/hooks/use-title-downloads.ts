/**
 * Online (Movy) downloads for a title page: per-movie/episode button state,
 * the quality and account sheets, a stopped-download notice, and queueing a
 * whole season at the preferred quality.
 */
import { useRouter } from "expo-router";
import React, { useRef, useState } from "react";
import type { ItemCard } from "@/core/library/catalog-api";
import { useClient } from "@/core/client/client-provider";
import { isReleased } from "@/core/content/release";
import {
  downloadButtonState,
  type DownloadButtonState,
} from "@/features/movy/components/download-button";
import type { DownloadTarget } from "@/features/movy/components/quality-sheet";
import { pickQuality } from "@/features/movy/lib/quality";
import { MovyError } from "@/features/movy/lib/types";
import { useMovy } from "@/features/movy/movy-provider";
import type { HybridEpisode } from "@/features/remote/lib/hybrid-episodes";
import type { RemoteDetail, RemoteMediaType } from "@/features/remote/lib/tmdb";
import { useAppDialog } from "@/shared/ui/app-dialog";

export function useTitleDownloads({
  item,
  remoteDetail,
  remoteMediaType,
  tmdbId,
  isOffline,
  selectedSeason,
  mergedSeasonEpisodes,
  playbackBlocked,
  playbackBlockedMessage,
  setActionError,
}: {
  item: ItemCard | null;
  remoteDetail: RemoteDetail | null;
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
  isOffline: boolean;
  selectedSeason: number | null;
  mergedSeasonEpisodes: HybridEpisode[];
  playbackBlocked: boolean;
  playbackBlockedMessage: string;
  setActionError: (message: string) => void;
}) {
  const movy = useMovy();
  const { preferences } = useClient();
  const { push } = useRouter();
  const showDialog = useAppDialog();
  const [downloadTarget, setDownloadTarget] = useState<DownloadTarget | null>(null);
  const [downloadAccountOpen, setDownloadAccountOpen] = useState(false);
  // A download picked while signed out opens its quality sheet after sign-in.
  const pendingDownload = useRef<DownloadTarget | null>(null);
  React.useEffect(() => {
    if (!movy.active || !pendingDownload.current) return;
    const target = pendingDownload.current;
    pendingDownload.current = null;
    setDownloadTarget(target);
  }, [movy.active]);

  function downloadRecordFor(
    seasonNumber: number | null,
    episodeNumber: number | null,
  ) {
    if (!remoteMediaType || tmdbId == null) return undefined;
    return movy.findDownload(
      remoteMediaType,
      tmdbId,
      seasonNumber,
      episodeNumber,
    );
  }
  // The download button only shows an icon; say why a download of this title
  // stopped (Wi-Fi only, a source error) instead of looking silently cancelled.
  const stoppedDownload =
    remoteMediaType && tmdbId != null
      ? movy.downloads
          .filter(
            (record) =>
              record.mediaType === remoteMediaType &&
              record.tmdbId === tmdbId &&
              (record.status === "paused" || record.status === "failed") &&
              !!record.error,
          )
          .sort((a, b) => b.createdAt - a.createdAt)[0]
      : undefined;
  const stoppedDownloadMessage = stoppedDownload
    ? `${stoppedDownload.status === "paused" ? "Download paused" : "Download failed"} · ${stoppedDownload.display}: ${stoppedDownload.error}`
    : "";
  function downloadStateFor(
    seasonNumber: number | null,
    episodeNumber: number | null,
  ): DownloadButtonState {
    return downloadButtonState(
      downloadRecordFor(seasonNumber, episodeNumber),
    );
  }
  function downloadProgressFor(
    seasonNumber: number | null,
    episodeNumber: number | null,
  ) {
    return downloadRecordFor(seasonNumber, episodeNumber)?.progress ?? 0;
  }
  function openDownload(
    seasonNumber: number | null,
    episodeNumber: number | null,
    episodeTitle?: string | null,
  ) {
    if (playbackBlocked) {
      setActionError(playbackBlockedMessage);
      return;
    }
    if (!remoteDetail || !remoteMediaType || tmdbId == null) {
      setActionError(
        "This title is not matched to TMDB, so downloads are unavailable.",
      );
      return;
    }
    const existing = downloadRecordFor(seasonNumber, episodeNumber);
    if (existing?.status === "completed") {
      setActionError("This download is already in your library.");
      return;
    }
    if (existing?.status === "paused") {
      void movy.resume(existing.id);
      return;
    }
    if (
      existing &&
      (existing.status === "queued" ||
        existing.status === "downloading" ||
        existing.status === "verifying")
    ) {
      push("/settings/downloads");
      return;
    }
    // A failed record may hold an expired signed URL. Open the quality sheet
    // so the user can mint a fresh link; the provider replaces the old record.
    const titleName = remoteDetail.title || item?.name || "";
    const isEpisode = remoteMediaType === "tv";
    const display = isEpisode
      ? `${titleName} · S${seasonNumber ?? 1}E${episodeNumber ?? 1}`
      : titleName;
    const target: DownloadTarget = {
      ref: {
        title: titleName,
        mediaType: remoteMediaType,
        year: remoteDetail.year ?? item?.year ?? null,
        tmdbId,
        imdbId: remoteDetail.imdbId ?? null,
        season: isEpisode ? (seasonNumber ?? 1) : null,
        episode: isEpisode ? (episodeNumber ?? 1) : null,
      },
      meta: {
        title: titleName,
        episodeTitle: episodeTitle ?? null,
        display,
        poster: remoteDetail.poster ?? item?.poster ?? null,
      },
    };
    if (!movy.active) {
      movy.clearError();
      pendingDownload.current = target;
      setDownloadAccountOpen(true);
      return;
    }
    setDownloadTarget(target);
  }
  // "Download season": every released online-only episode of the selected
  // season, queued at the preferred quality without a sheet per episode.
  const [seasonQueueing, setSeasonQueueing] = useState(false);
  const seasonDownloadEpisodes =
    !isOffline && remoteMediaType === "tv" && remoteDetail && tmdbId != null
      ? mergedSeasonEpisodes.filter(
          (episode) => episode.remote && !episode.local && isReleased(episode.airDate),
        )
      : [];
  const seasonRecords = seasonDownloadEpisodes.map((episode) =>
    downloadRecordFor(episode.seasonNumber, episode.number),
  );
  const seasonStates = seasonRecords.map((record) => downloadButtonState(record));
  const seasonDownloadState: DownloadButtonState = seasonQueueing
    ? "queued"
    : seasonStates.length && seasonStates.every((state) => state === "done")
      ? "done"
      : seasonStates.includes("downloading")
        ? "downloading"
        : seasonStates.includes("queued")
          ? "queued"
          : seasonStates.includes("paused")
            ? "paused"
            : "idle";
  const seasonDownloadProgress = seasonRecords.length
    ? seasonRecords.reduce(
        (sum, record) =>
          sum + (record?.status === "completed" ? 1 : (record?.progress ?? 0)),
        0,
      ) / seasonRecords.length
    : 0;
  // Season downloads live in the season's ⋯ menu.
  const seasonDownloadLabel = !seasonDownloadEpisodes.length
    ? null
    : seasonQueueing
      ? "Queueing episodes…"
      : seasonDownloadState === "done"
        ? "Season downloaded"
        : seasonDownloadState === "idle"
          ? `Download season (${seasonDownloadEpisodes.length})`
          : `Season downloading · ${Math.round(seasonDownloadProgress * 100)}%`;
  async function queueSeasonDownloads(
    episodes: typeof seasonDownloadEpisodes,
  ) {
    if (!remoteDetail || !remoteMediaType || tmdbId == null) return;
    setSeasonQueueing(true);
    setActionError("");
    const titleName = remoteDetail.title || item?.name || "";
    let queued = 0;
    let lastError: unknown = null;
    for (const episode of episodes) {
      const existing = downloadRecordFor(episode.seasonNumber, episode.number);
      if (existing && existing.status !== "failed") continue;
      const ref = {
        title: titleName,
        mediaType: remoteMediaType,
        year: remoteDetail.year ?? item?.year ?? null,
        tmdbId,
        imdbId: remoteDetail.imdbId ?? null,
        season: episode.seasonNumber,
        episode: episode.number,
      };
      try {
        const reply = await movy.loadOptions(ref);
        const choice = pickQuality(reply.options, preferences.movyMaxHeight);
        if (!choice) continue;
        await movy.download(ref, choice.option, {
          title: titleName,
          episodeTitle: episode.title,
          display: `${titleName} · S${episode.seasonNumber}E${episode.number}`,
          poster: remoteDetail.poster ?? item?.poster ?? null,
        });
        queued += 1;
      } catch (cause) {
        lastError = cause;
        // Out of quota or signed out: the rest would fail the same way.
        if (cause instanceof MovyError && (cause.code === "quota" || cause.code === "auth"))
          break;
      }
    }
    setSeasonQueueing(false);
    if (lastError)
      setActionError(
        queued
          ? `Queued ${queued} ${queued === 1 ? "episode" : "episodes"}. ${lastError instanceof Error ? lastError.message : ""}`.trim()
          : lastError instanceof Error
            ? lastError.message
            : "Could not start the season download.",
      );
  }
  function downloadSeason() {
    if (playbackBlocked) {
      setActionError(playbackBlockedMessage);
      return;
    }
    if (seasonQueueing) return;
    if (seasonDownloadState === "downloading" || seasonDownloadState === "queued" || seasonDownloadState === "done") {
      push("/settings/downloads");
      return;
    }
    if (!movy.active) {
      movy.clearError();
      setDownloadAccountOpen(true);
      return;
    }
    const pending = seasonDownloadEpisodes.filter((episode) => {
      const record = downloadRecordFor(episode.seasonNumber, episode.number);
      return !record || record.status === "failed";
    });
    if (!pending.length) {
      setActionError("Every released episode of this season is already downloaded or queued.");
      return;
    }
    showDialog(
      `Download season ${selectedSeason ?? ""}`.trim(),
      `Queue ${pending.length} ${pending.length === 1 ? "episode" : "episodes"} at your maximum download quality. Each episode uses one download from your account quota.`,
      [
        {
          text: `Download ${pending.length} ${pending.length === 1 ? "episode" : "episodes"}`,
          onPress: () => void queueSeasonDownloads(pending),
        },
      ],
    );
  }
  function closeAccount() {
    setDownloadAccountOpen(false);
    pendingDownload.current = null;
  }
  function closeQuality() {
    setDownloadTarget(null);
  }
  function switchToAccount() {
    movy.clearError();
    setDownloadTarget(null);
    setDownloadAccountOpen(true);
  }

  return {
    stoppedDownloadMessage,
    downloadStateFor,
    downloadProgressFor,
    openDownload,
    seasonDownloadLabel,
    downloadSeason,
    downloadTarget,
    downloadAccountOpen,
    closeAccount,
    closeQuality,
    switchToAccount,
  };
}

export type TitleDownloads = ReturnType<typeof useTitleDownloads>;
