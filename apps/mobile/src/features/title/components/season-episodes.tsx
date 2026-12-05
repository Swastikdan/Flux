/**
 * Paged episode list for the selected season on a title page. Each row merges
 * the local file (if any) with the online episode and derives its watched
 * state and progress from local or remote progress.
 */
import { useState } from "react";
import { View } from "react-native";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import type { DownloadButtonState } from "@/features/movy/components/download-button";
import type { HybridEpisode } from "@/features/remote/lib/hybrid-episodes";
import { isRemotePlayed, remoteEpisodeWatch } from "@/features/remote/lib/remote-progress";
import type { RemoteMediaType } from "@/features/remote/lib/tmdb";
import { Button } from "@/shared/ui/button";
import { HybridEpisodeCard } from "@/features/title/components/hybrid-episode-card";

const EPISODE_PAGE_SIZE = 30;

/**
 * A season can hold hundreds of episodes. Render a bounded page instead of
 * mounting every card inside the title screen's ScrollView.
 */
export function SeasonEpisodes({
  episodes,
  api,
  play,
  progress,
  overrides,
  onToggleWatched,
  selecting,
  selectedIds,
  onToggleSelected,
  onLongPressEpisode,
  onPlayRemote,
  remoteMediaType,
  tmdbId,
  onToggleRemoteWatched,
  onLongPressRemoteEpisode,
  onDownload,
  downloadStateFor,
  downloadProgressFor,
  onlineBlocked = false,
}: {
  onlineBlocked?: boolean;
  episodes: HybridEpisode[];
  api: LocalCatalog;
  play: (fileId: number) => void;
  progress: ProgressSink;
  overrides: Record<number, boolean>;
  onToggleWatched: (ep: ItemCard) => void;
  selecting: boolean;
  selectedIds: Set<number>;
  onToggleSelected: (ep: ItemCard) => void;
  onLongPressEpisode: (ep: ItemCard, watched: boolean) => void;
  onPlayRemote: (season: number, episode: number) => void;
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
  onToggleRemoteWatched: (
    season: number,
    episode: number,
    watched: boolean,
  ) => void;
  onLongPressRemoteEpisode: (
    season: number,
    episode: number,
    watched: boolean,
  ) => void;
  onDownload: (
    season: number,
    episode: number,
    episodeTitle?: string | null,
  ) => void;
  downloadStateFor: (
    season: number,
    episode: number,
  ) => DownloadButtonState;
  downloadProgressFor: (season: number, episode: number) => number;
}) {
  const [limit, setLimit] = useState(EPISODE_PAGE_SIZE);
  const visible = episodes.slice(0, limit);
  return (
    <View className="gap-[18px] pt-3">
      {visible.map((episode) => {
        const local = episode.local;
        const localWatched = local
          ? (overrides[local.id] ??
            (progress.latest(local.id)?.played ||
              Boolean(local.watch?.played)))
          : false;
        const remoteWatched =
          !local && remoteMediaType && tmdbId
            ? isRemotePlayed(
                remoteMediaType,
                tmdbId,
                episode.seasonNumber,
                episode.number,
              )
            : false;
        const watched = local ? localWatched : remoteWatched;
        const remoteWatch =
          !local && remoteMediaType && tmdbId
            ? remoteEpisodeWatch(
                remoteMediaType,
                tmdbId,
                episode.seasonNumber,
                episode.number,
              )
            : null;
        const localWatch = local
          ? (progress.latest(local.id) ?? local.watch)
          : null;
        const progressValue = local
          ? localWatch?.position && localWatch?.duration
            ? Math.min(1, localWatch.position / localWatch.duration)
            : null
          : remoteWatch?.duration
            ? Math.min(1, remoteWatch.position / remoteWatch.duration)
            : null;
        const selectable = Boolean(local);
        return (
          <HybridEpisodeCard
            key={episode.key}
            episode={episode}
            api={api}
            watched={watched}
            progress={progressValue}
            selecting={selecting && selectable}
            selected={local ? selectedIds.has(local.id) : false}
            disabled={
              selecting
                ? !selectable
                : !local?.fileId && (!episode.remote || onlineBlocked)
            }
            onPress={() => {
              if (selecting) {
                if (local) onToggleSelected(local);
                return;
              }
              if (local?.fileId) play(local.fileId);
              else if (episode.remote && !onlineBlocked)
                onPlayRemote(episode.remote.season, episode.remote.number);
            }}
            onLongPress={() => {
              if (selecting) {
                if (local) onToggleSelected(local);
                return;
              }
              if (local) onLongPressEpisode(local, localWatched);
              else if (episode.remote)
                onLongPressRemoteEpisode(
                  episode.remote.season,
                  episode.remote.number,
                  remoteWatched,
                );
            }}
            onToggleWatched={
              selecting
                ? undefined
                : local
                  ? () => onToggleWatched(local)
                  : episode.remote
                    ? () =>
                        onToggleRemoteWatched(
                          episode.remote!.season,
                          episode.remote!.number,
                          remoteWatched,
                        )
                    : undefined
            }
            downloadState={
              episode.remote
                ? downloadStateFor(episode.seasonNumber, episode.number)
                : undefined
            }
            downloadProgress={
              episode.remote
                ? downloadProgressFor(episode.seasonNumber, episode.number)
                : 0
            }
            onDownload={
              episode.remote
                ? () =>
                    onDownload(
                      episode.seasonNumber,
                      episode.number,
                      episode.title,
                    )
                : undefined
            }
          />
        );
      })}
      {episodes.length > limit && (
        <Button
          label={`Show ${Math.min(EPISODE_PAGE_SIZE, episodes.length - limit)} more episodes`}
          onPress={() => setLimit((current) => current + EPISODE_PAGE_SIZE)}
        />
      )}
    </View>
  );
}
