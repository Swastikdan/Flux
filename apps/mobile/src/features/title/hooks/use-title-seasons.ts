/**
 * Season and episode state for a title page: the merged local/online season
 * list, per-season watch info, the selected season's episodes (local merged
 * with TMDB), sort order and the optimistic per-episode watched overrides.
 */
import React, { useMemo, useState } from "react";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { ItemCard, TitleDetail } from "@/core/library/catalog-api";
import { useResource } from "@/core/resources/use-resource";
import { mergeEpisodes, mergeSeasons } from "@/features/remote/lib/hybrid-episodes";
import { prefetchImages } from "@/features/remote/lib/prefetch";
import { isRemotePlayed, type RemoteProgress } from "@/features/remote/lib/remote-progress";
import {
  fetchSeason,
  peekSeason,
  type RemoteDetail,
  type RemoteMediaType,
} from "@/features/remote/lib/tmdb";
import { defaultSeasonNumber, seasonComplete } from "@/features/title/lib/default-season";

export function useTitleSeasons({
  detail,
  remoteDetail,
  onlineEnabled,
  progress,
  remoteProgress,
  remoteMediaType,
  tmdbId,
}: {
  detail: TitleDetail | null;
  remoteDetail: RemoteDetail | null;
  onlineEnabled: boolean;
  progress: ProgressSink;
  /** Read only to recompute watch info when remote progress changes. */
  remoteProgress: RemoteProgress[];
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
}) {
  const item = detail?.item ?? null;
  const [episodeSort, setEpisodeSort] = useState<"oldest" | "newest">("oldest");
  const [season, setSeason] = useState<number | null>(null);
  const [episodesWatchedOverride, setEpisodesWatchedOverride] = useState<
    Record<number, boolean>
  >({});

  // Drop overrides the refreshed detail now agrees with.
  const episodeSnapshot = detail?.episodes;
  const [previousEpisodeSnapshot, setPreviousEpisodeSnapshot] = useState(episodeSnapshot);
  if (previousEpisodeSnapshot !== episodeSnapshot) {
    setPreviousEpisodeSnapshot(episodeSnapshot);
    if (Object.keys(episodesWatchedOverride).length) {
      const saved = new Map(episodeSnapshot?.map((episode) => [episode.id, Boolean(episode.watch?.played)]));
      setEpisodesWatchedOverride(Object.fromEntries(Object.entries(episodesWatchedOverride)
        .filter(([id, played]) => saved.has(Number(id)) && saved.get(Number(id)) !== played)));
    }
  }

  const seasonOptions = useMemo(
    () => mergeSeasons(detail?.seasons ?? [], remoteDetail?.seasons ?? []),
    [detail?.seasons, remoteDetail?.seasons],
  );
  const seasonPickerOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const episode of detail?.episodes ?? []) {
      const number = episode.seasonNumber ?? 1;
      counts.set(number, (counts.get(number) ?? 0) + 1);
    }
    for (const season of remoteDetail?.seasons ?? []) {
      counts.set(season.number, season.episodes);
    }
    return seasonOptions.map((option) => ({ ...option, count: counts.get(option.number) }));
  }, [detail?.episodes, remoteDetail?.seasons, seasonOptions]);
  const seasonWatchInfo = React.useMemo(() => {
    void remoteProgress;
    // Episode number -> card, once per season. The old nested find made this
    // O(seasons × episodes²) on a large series and ran before first paint.
    const localBySeason = new Map<number, Map<number, ItemCard>>();
    for (const episode of detail?.episodes ?? []) {
      const seasonNumber = episode.seasonNumber ?? 1;
      let episodes = localBySeason.get(seasonNumber);
      if (!episodes) {
        episodes = new Map();
        localBySeason.set(seasonNumber, episodes);
      }
      episodes.set(episode.episodeNumber ?? 1, episode);
    }
    const remoteCounts = new Map<number, number>();
    for (const remoteSeason of onlineEnabled ? (remoteDetail?.seasons ?? []) : []) {
      remoteCounts.set(remoteSeason.number, remoteSeason.episodes);
    }
    return seasonOptions.map((option) => {
      const localEpisodes = localBySeason.get(option.number);
      const remoteCount = remoteCounts.get(option.number) ?? 0;
      const episodeNumbers = [...new Set([
        ...Array.from({ length: remoteCount }, (_, i) => i + 1),
        ...(localEpisodes?.keys() ?? []),
      ])].sort((a, b) => a - b);
      return {
        number: option.number,
        episodeNumbers,
        totalEpisodes: episodeNumbers.length,
        isEpisodeWatched: (number: number) => {
          const localEpisode = localEpisodes?.get(number);
          if (localEpisode?.fileId) {
            return episodesWatchedOverride[localEpisode.id]
              ?? progress.latest(localEpisode.id)?.played
              ?? Boolean(localEpisode.watch?.played);
          }
          return Boolean(onlineEnabled && remoteMediaType && tmdbId &&
            isRemotePlayed(remoteMediaType, tmdbId, option.number, number));
        },
      };
    });
  }, [detail?.episodes, episodesWatchedOverride, onlineEnabled, progress, remoteDetail?.seasons,
    remoteMediaType, remoteProgress, seasonOptions, tmdbId]);
  const defaultSeason = defaultSeasonNumber(seasonWatchInfo);
  const selectedSeason = season != null && seasonOptions.some((option) => option.number === season)
    ? season
    : defaultSeason ?? detail?.seasons?.[0]?.number ?? null;
  const selectedSeasonRemote = useResource(
    (signal) =>
      onlineEnabled && remoteMediaType === "tv" &&
      tmdbId != null &&
      selectedSeason != null
        ? fetchSeason(tmdbId, selectedSeason, signal)
        : Promise.resolve([]),
    [onlineEnabled, remoteMediaType, selectedSeason, tmdbId],
    "media-season",
    () =>
      onlineEnabled && remoteMediaType === "tv" &&
      tmdbId != null &&
      selectedSeason != null
        ? peekSeason(tmdbId, selectedSeason)
        : null,
  );
  const localSeasonEpisodes = useMemo(
    () =>
      detail?.episodes?.filter(
        (episode) =>
          !detail.seasons?.length || episode.seasonNumber === selectedSeason,
      ) ?? [],
    [detail, selectedSeason],
  );
  const mergedSeasonEpisodes = useMemo(
    () =>
      mergeEpisodes({
        local: localSeasonEpisodes,
        remote: selectedSeasonRemote.value ?? [],
        season: selectedSeason ?? 1,
        fallbackArtwork: item?.backdrop || item?.poster || null,
      }),
    [
      item?.backdrop,
      item?.poster,
      localSeasonEpisodes,
      selectedSeasonRemote.value,
      selectedSeason,
    ],
  );
  const sortedSeasonEpisodes = useMemo(
    () => episodeSort === "newest" ? [...mergedSeasonEpisodes].reverse() : mergedSeasonEpisodes,
    [episodeSort, mergedSeasonEpisodes],
  );
  React.useEffect(() => {
    if (!remoteDetail) return;
    prefetchImages(
      [remoteDetail.poster, remoteDetail.backdrop, remoteDetail.logo],
      3,
    );
  }, [remoteDetail]);
  React.useEffect(() => {
    prefetchImages(
      (selectedSeasonRemote.value ?? [])
        .slice(0, 10)
        .map((episode) => episode.still),
      10,
    );
  }, [selectedSeasonRemote.value]);
  const selectedWatchInfo = seasonWatchInfo.find((entry) => entry.number === selectedSeason);
  const selectedSeasonWatched = selectedWatchInfo ? seasonComplete(selectedWatchInfo) : false;

  return {
    episodeSort,
    setEpisodeSort,
    setSeason,
    episodesWatchedOverride,
    setEpisodesWatchedOverride,
    seasonOptions,
    seasonPickerOptions,
    seasonWatchInfo,
    selectedSeason,
    selectedSeasonRemote,
    localSeasonEpisodes,
    mergedSeasonEpisodes,
    sortedSeasonEpisodes,
    selectedWatchInfo,
    selectedSeasonWatched,
  };
}

export type TitleSeasons = ReturnType<typeof useTitleSeasons>;
