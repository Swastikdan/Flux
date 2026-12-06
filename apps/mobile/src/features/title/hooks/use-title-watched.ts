/**
 * Watched-state actions for a title page: whole title, selected season, and
 * single local or online episodes. Updates are optimistic (via the season
 * hook's overrides) and roll back with an error message on failure.
 */
import { useMemo, useRef, useState } from "react";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { ItemCard, LocalCatalog, TitleDetail } from "@/core/library/catalog-api";
import { applyTitleAction } from "@/features/catalog/lib/title-actions";
import {
  isRemotePlayed,
  markRemoteEpisodePlayed,
  markRemoteEpisodesPlayed,
  markRemotePlayed,
  type RemoteProgress,
} from "@/features/remote/lib/remote-progress";
import type { RemoteDetail, RemoteMediaType } from "@/features/remote/lib/tmdb";
import { triggerHaptic } from "@/shared/lib/haptics";
import type { TitleSeasons } from "@/features/title/hooks/use-title-seasons";

export function useTitleWatched({
  api,
  progress,
  detail,
  remoteDetail,
  remoteMediaType,
  tmdbId,
  onlineEnabled,
  isOffline,
  remoteProgress,
  seasons,
  retry,
  setActionError,
}: {
  api: LocalCatalog;
  progress: ProgressSink;
  detail: TitleDetail | null;
  remoteDetail: RemoteDetail | null;
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
  onlineEnabled: boolean;
  isOffline: boolean;
  remoteProgress: RemoteProgress[];
  seasons: TitleSeasons;
  retry: () => void;
  setActionError: (message: string) => void;
}) {
  const item = detail?.item ?? null;
  const {
    episodesWatchedOverride,
    setEpisodesWatchedOverride,
    selectedWatchInfo,
    selectedSeasonWatched,
    localSeasonEpisodes,
    mergedSeasonEpisodes,
    setSeason,
  } = seasons;
  const [seasonBusy, setSeasonBusy] = useState(false);
  const [overrideWatched, setOverrideWatched] = useState<boolean | null>(null);
  const watchedBusy = useRef(false);

  const remoteSeriesWatched = useMemo(() => {
    void remoteProgress;
    return remoteMediaType && tmdbId
      ? isRemotePlayed(remoteMediaType, tmdbId)
      : false;
  }, [remoteProgress, remoteMediaType, tmdbId]);
  const episodeWatched = (episode: ItemCard) =>
    episodesWatchedOverride[episode.id] ??
    progress.latest(episode.id)?.played ?? Boolean(episode.watch?.played);
  const localSeriesWatched = Boolean(item?.watch?.played);
  const isSeriesWatched =
    overrideWatched ??
    (isOffline
      ? localSeriesWatched || (onlineEnabled && remoteSeriesWatched)
      : remoteSeriesWatched);

  async function watched() {
    if (!item || watchedBusy.current) return;
    watchedBusy.current = true;
    const nextPlayed = !isSeriesWatched;
    setOverrideWatched(nextPlayed);
    const ids = (detail?.episodes ?? []).map((episode) => episode.id);
    setEpisodesWatchedOverride(Object.fromEntries(ids.map((id) => [id, nextPlayed])));
    try {
      const local = isOffline ? (ids.length
        ? Promise.all([progress.forgetMany(ids), api.setEpisodesWatched(ids, nextPlayed)])
        : applyTitleAction(api, progress, item.id, nextPlayed ? "finished" : "remove")) : undefined;
      const remote = remoteMediaType && tmdbId && (onlineEnabled || remoteSeriesWatched)
        ? markRemotePlayed(
          remoteMediaType,
          tmdbId,
          nextPlayed,
          remoteDetail?.seasons.map((season) => ({
            season: season.number,
            episodes: Array.from({ length: season.episodes }, (_, index) => index + 1),
          })),
        ) : undefined;
      await Promise.all([local, remote]);
    } catch (error) {
      setOverrideWatched(null);
      setEpisodesWatchedOverride({});
      setActionError(error instanceof Error ? error.message : "Could not update watched state.");
    } finally {
      watchedBusy.current = false;
      retry();
    }
  }
  async function markSeasonWatched() {
    if (watchedBusy.current || !selectedWatchInfo) return;
    const seasonNumber = selectedWatchInfo.number;
    const played = !selectedSeasonWatched;
    const ids = localSeasonEpisodes.map((episode) => episode.id);
    const numbers = [...new Set([
      ...selectedWatchInfo.episodeNumbers,
      ...mergedSeasonEpisodes.map((episode) => episode.number),
    ])];
    if (!numbers.length) return;
    watchedBusy.current = true;
    setSeason(seasonNumber);
    setSeasonBusy(true);
    setOverrideWatched(null);
    setActionError("");
    setEpisodesWatchedOverride((previous) => ({
      ...previous,
      ...Object.fromEntries(ids.map((id) => [id, played])),
    }));
    try {
      const local = ids.length ? Promise.all([
        progress.forgetMany(ids),
        api.setEpisodesWatched(ids, played),
      ]) : undefined;
      const remote = onlineEnabled && remoteMediaType === "tv" && tmdbId
        ? markRemoteEpisodesPlayed(remoteMediaType, tmdbId, seasonNumber, numbers, played)
        : undefined;
      await Promise.all([local, remote]);
      triggerHaptic("selection");
    } catch (error) {
      setEpisodesWatchedOverride((previous) => {
        const next = { ...previous };
        for (const id of ids) delete next[id];
        return next;
      });
      setActionError(error instanceof Error ? error.message : "Could not update the season.");
    } finally {
      watchedBusy.current = false;
      setSeasonBusy(false);
      retry();
    }
  }
  async function toggleEpisodeWatched(ep: ItemCard) {
    if (watchedBusy.current) return;
    const currentEpPlayed = episodeWatched(ep);
    setOverrideWatched(null);
    const nextPlayed = !currentEpPlayed;
    setEpisodesWatchedOverride((prev) => ({ ...prev, [ep.id]: nextPlayed }));
    try {
      await Promise.all([progress.forgetMany([ep.id]), api.setEpisodesWatched([ep.id], nextPlayed)]);
      retry();
    } catch (error) {
      setEpisodesWatchedOverride((previous) => ({ ...previous, [ep.id]: currentEpPlayed }));
      setActionError(error instanceof Error ? error.message : "Could not update episode progress.");
    }
  }
  async function toggleRemoteEpisode(
    seasonNumber: number,
    episodeNumber: number,
    watchedState: boolean,
  ) {
    if (watchedBusy.current || !remoteMediaType || !tmdbId) return;
    setOverrideWatched(null);
    try {
      await markRemoteEpisodePlayed(
        remoteMediaType,
        tmdbId,
        seasonNumber,
        episodeNumber,
        !watchedState,
      );
      triggerHaptic("selection");
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Could not update episode progress.",
      );
    }
  }

  return {
    seasonBusy,
    remoteSeriesWatched,
    isSeriesWatched,
    episodeWatched,
    watched,
    markSeasonWatched,
    toggleEpisodeWatched,
    toggleRemoteEpisode,
  };
}
