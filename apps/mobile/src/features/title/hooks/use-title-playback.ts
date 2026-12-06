/**
 * What the title page's primary action plays: picks the next local or online
 * episode (or the movie), builds its label, guards blocked playback, opens
 * the online player, and handles `autoPlay` deep links once per title.
 */
import { useRouter } from "expo-router";
import React, { useRef } from "react";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { TitleDetail } from "@/core/library/catalog-api";
import { playbackAction } from "@/features/catalog/lib/playback-action";
import { lockPlayerLandscape } from "@/features/player/hooks/use-player-orientation";
import { mergeEpisodes } from "@/features/remote/lib/hybrid-episodes";
import { getRemoteTitleProgress, remoteEpisodeWatch } from "@/features/remote/lib/remote-progress";
import { peekSeason, type RemoteDetail, type RemoteMediaType } from "@/features/remote/lib/tmdb";
import { playbackSeasonNumber } from "@/features/title/lib/default-season";
import { useAppDialog } from "@/shared/ui/app-dialog";
import type { TitleSeasons } from "@/features/title/hooks/use-title-seasons";
import type { useTitleWatched } from "@/features/title/hooks/use-title-watched";

export function useTitlePlayback({
  detail,
  remoteDetail,
  remoteMediaType,
  tmdbId,
  onlineEnabled,
  onlineBlocked,
  isOffline,
  hasEpisodes,
  playbackBlocked,
  playbackBlockedMessage,
  progress,
  seasons,
  watched,
  autoPlay,
  autoSeason,
  autoEpisode,
  play,
  setActionError,
}: {
  detail: TitleDetail | null;
  remoteDetail: RemoteDetail | null;
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
  onlineEnabled: boolean;
  /** Marked "online playback unavailable": only local files may play. */
  onlineBlocked: boolean;
  isOffline: boolean;
  hasEpisodes: boolean;
  playbackBlocked: boolean;
  playbackBlockedMessage: string;
  progress: ProgressSink;
  seasons: TitleSeasons;
  watched: ReturnType<typeof useTitleWatched>;
  autoPlay: boolean;
  autoSeason: number | null;
  autoEpisode: number | null;
  play: (fileId: number) => void;
  setActionError: (message: string) => void;
}) {
  const { push } = useRouter();
  const showDialog = useAppDialog();
  const item = detail?.item ?? null;
  const { seasonWatchInfo, selectedSeason, mergedSeasonEpisodes, selectedSeasonRemote } = seasons;
  const { episodeWatched, remoteSeriesWatched, toggleRemoteEpisode } = watched;

  const remoteTitleWatch =
    remoteMediaType && tmdbId
      ? getRemoteTitleProgress(remoteMediaType, tmdbId)
      : null;
  const playbackSeason = playbackSeasonNumber(seasonWatchInfo, selectedSeason);
  const playbackWatchInfo = seasonWatchInfo.find((entry) => entry.number === playbackSeason);
  const playbackEpisodes = playbackSeason === selectedSeason ? mergedSeasonEpisodes : mergeEpisodes({
    local: detail?.episodes?.filter((episode) => (episode.seasonNumber ?? 1) === playbackSeason) ?? [],
    remote: onlineEnabled && tmdbId && playbackSeason != null ? peekSeason(tmdbId, playbackSeason) ?? [] : [],
    season: playbackSeason ?? 1,
    fallbackArtwork: null,
  });
  const nextPlayable = playbackEpisodes.find((episode) => episode.local?.fileId || episode.remote);
  const firstUnwatched = playbackWatchInfo?.episodeNumbers.find((number) => !playbackWatchInfo.isEpisodeWatched(number));
  const targetNumber = firstUnwatched ?? playbackWatchInfo?.episodeNumbers[0] ?? nextPlayable?.number;
  const target = playbackEpisodes.find((episode) => episode.number === targetNumber) ??
    (targetNumber == null ? nextPlayable : undefined);
  const canStreamTarget = onlineEnabled && remoteMediaType === "tv" && tmdbId != null &&
    remoteDetail?.seasons.some((entry) => entry.number === playbackSeason && targetNumber != null && targetNumber <= entry.episodes);
  const streamPlay = target?.local?.fileId
    ? { kind: "local" as const, episode: target.local }
    : target?.remote
      ? { kind: "remote" as const, remote: target.remote }
      : canStreamTarget && playbackSeason != null && targetNumber != null
        ? { kind: "remote" as const, remote: { season: playbackSeason, number: targetNumber } }
        : null;
  const localFallback = playbackEpisodes.find((episode) => episode.local?.fileId)?.local;
  const hybridPlay = !onlineBlocked
    ? streamPlay
    : streamPlay?.kind === "local"
      ? streamPlay
      : localFallback
        ? { kind: "local" as const, episode: localFallback }
        : null;
  const chosenEpisode =
    selectedSeasonRemote.value?.[0]?.number ??
    mergedSeasonEpisodes[0]?.number ??
    null;

  function openRemotePlayer(
    seasonNumber: number | null,
    episodeNumber: number | null,
    display: string,
  ) {
    if (playbackBlocked) {
      setActionError(playbackBlockedMessage);
      return;
    }
    if (onlineBlocked) {
      setActionError(
        "Online playback is marked unavailable for this title. Download it to watch offline.",
      );
      return;
    }
    if (!tmdbId || !remoteMediaType) {
      setActionError(
        "This title is not matched to TMDB, so the online source is unavailable.",
      );
      return;
    }
    lockPlayerLandscape();
    push({
      pathname: "/player/remote",
      params: {
        mediaType: remoteMediaType,
        tmdbId: String(tmdbId),
        season: seasonNumber != null ? String(seasonNumber) : "",
        episode: episodeNumber != null ? String(episodeNumber) : "",
        title: remoteDetail?.title || item?.name || "",
        display,
      },
    });
  }
  function playOnlineEpisode(seasonNumber: number, episodeNumber: number) {
    const titleName = remoteDetail?.title || item?.name || "";
    openRemotePlayer(
      seasonNumber,
      episodeNumber,
      `${titleName} · S${seasonNumber}E${episodeNumber}`,
    );
  }
  function playOnlineMovie() {
    const titleName = remoteDetail?.title || item?.name || "";
    openRemotePlayer(null, null, titleName);
  }
  /** Long-press sheet for an episode that only exists online. */
  function openRemoteEpisodeActions(
    seasonNumber: number,
    episodeNumber: number,
    watchedState: boolean,
  ) {
    showDialog(
      `${item?.name ?? "Episode"} · S${seasonNumber}E${episodeNumber}`,
      "Episode actions",
      [
        {
          text: watchedState ? "Mark as unwatched" : "Mark as finished",
          onPress: () =>
            void toggleRemoteEpisode(
              seasonNumber,
              episodeNumber,
              watchedState,
            ),
        },
        {
          text: "Play",
          onPress: () => playOnlineEpisode(seasonNumber, episodeNumber),
        },
      ],
    );
  }

  const detailAction = playbackAction(item ?? {}, detail?.episodes ?? []);
  function getFirstPlayableFileId() {
    return detail?.file?.fileId ?? detailAction.fileId;
  }
  const remoteMoviePlayable =
    !isOffline && !onlineBlocked && remoteMediaType === "movie" && tmdbId != null;
  const remoteTargetWatch =
    hybridPlay?.kind === "remote" && remoteMediaType && tmdbId
      ? remoteEpisodeWatch(
          remoteMediaType,
          tmdbId,
          hybridPlay.remote.season,
          hybridPlay.remote.number,
        )
      : null;
  const remotePlayLabel = remoteSeriesWatched
    ? "Watch again"
    : ((hasEpisodes ? remoteTargetWatch : remoteTitleWatch)?.position ?? 0) > 0
      ? "Continue watching"
      : "Start watching";
  const hybridBaseLabel =
    remoteMoviePlayable
      ? remotePlayLabel
      : hybridPlay?.kind === "remote"
        ? remotePlayLabel
        : hybridPlay?.kind === "local"
          ? episodeWatched(hybridPlay.episode)
            ? "Watch again"
            : ((progress.latest(hybridPlay.episode.id)?.position ?? hybridPlay.episode.watch?.position) ?? 0) > 0
              ? "Continue watching" : "Start watching"
          : detailAction.label;
  const nextEpisodeNumber = hasEpisodes
    ? hybridPlay?.kind === "local"
      ? (hybridPlay.episode.episodeNumber ?? null)
      : hybridPlay?.kind === "remote"
        ? hybridPlay.remote.number
        : null
    : null;
  // Name the exact season and episode the play action will open.
  const hybridLabel =
    nextEpisodeNumber != null
      ? `${hybridBaseLabel} ${playbackSeason != null ? `S${playbackSeason}` : ""}E${nextEpisodeNumber}`
      : hybridBaseLabel;
  const hybridDisabled = hasEpisodes
    ? !hybridPlay
    : !getFirstPlayableFileId() && !remoteMoviePlayable;
  function playHybrid() {
    if (playbackBlocked) {
      setActionError(playbackBlockedMessage);
      return;
    }
    if (hybridPlay?.kind === "local") {
      if (hybridPlay.episode.fileId != null)
        play(hybridPlay.episode.fileId);
      return;
    }
    if (hybridPlay?.kind === "remote") {
      playOnlineEpisode(hybridPlay.remote.season, hybridPlay.remote.number);
      return;
    }
    if (remoteMoviePlayable) {
      playOnlineMovie();
      return;
    }
    if (hasEpisodes) return;
    const fileId = getFirstPlayableFileId();
    if (fileId) play(fileId);
  }
  function guardedPlay(fileId: number) {
    if (playbackBlocked) {
      setActionError(playbackBlockedMessage);
      return;
    }
    play(fileId);
  }
  const autoOpened = useRef(false);
  React.useEffect(() => {
    if (!autoPlay || autoOpened.current || !item) return;
    // The blocked state already renders a notice and hides the action bar.
    if (playbackBlocked) return;
    autoOpened.current = true;
    if (onlineBlocked) {
      if (hybridPlay) setTimeout(playHybrid, 0);
      return;
    }
    // Navigate after the detail surface has mounted. This also keeps the
    // auto-play decision out of the render/effect commit path.
    const timer = setTimeout(() => {
      if (isOffline) {
        if (hybridPlay) {
          playHybrid();
          return;
        }
        if (remoteMediaType === "tv") {
          playOnlineEpisode(
            autoSeason ?? selectedSeason ?? 1,
            autoEpisode ?? chosenEpisode ?? 1,
          );
          return;
        }
        if (remoteMediaType === "movie") playOnlineMovie();
        return;
      }
      if (remoteMediaType === "tv") {
        playOnlineEpisode(
          autoSeason ?? selectedSeason ?? 1,
          autoEpisode ?? chosenEpisode ?? 1,
        );
        return;
      }
      playOnlineMovie();
    }, 0);
    return () => clearTimeout(timer);
    // The effect intentionally runs once per title; values are read at open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, item]);

  return {
    hybridLabel,
    hybridDisabled,
    playHybrid,
    guardedPlay,
    playOnlineEpisode,
    openRemoteEpisodeActions,
  };
}
