/**
 * The "Episodes" tab of a title page: season picker (with season watched and
 * season download actions) above the selected season's episode list.
 */
import { View } from "react-native";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { LocalCatalog } from "@/core/library/catalog-api";
import type { RemoteMediaType } from "@/features/remote/lib/tmdb";
import { Notice } from "@/shared/ui/notice";
import { EpisodeListSkeleton, SeasonPickerSkeleton } from "@/shared/ui/skeleton";
import type { useEpisodeSelection } from "@/features/title/hooks/use-episode-selection";
import type { TitleDownloads } from "@/features/title/hooks/use-title-downloads";
import type { useTitlePlayback } from "@/features/title/hooks/use-title-playback";
import type { TitleSeasons } from "@/features/title/hooks/use-title-seasons";
import type { useTitleWatched } from "@/features/title/hooks/use-title-watched";
import { SeasonEpisodes } from "@/features/title/components/season-episodes";
import { SeasonPicker } from "@/features/title/components/season-picker";

export function TitleEpisodesPage({
  api,
  progress,
  onlineEnabled,
  remoteLoading,
  remoteMediaType,
  tmdbId,
  onlineBlocked,
  seasons,
  watchState,
  selection,
  downloads,
  playback,
}: {
  api: LocalCatalog;
  progress: ProgressSink;
  onlineEnabled: boolean;
  remoteLoading: boolean;
  remoteMediaType: RemoteMediaType | null;
  tmdbId: number | null;
  onlineBlocked: boolean;
  seasons: TitleSeasons;
  watchState: ReturnType<typeof useTitleWatched>;
  selection: ReturnType<typeof useEpisodeSelection>;
  downloads: TitleDownloads;
  playback: ReturnType<typeof useTitlePlayback>;
}) {
  return (
    <View className="gap-[18px]">
      {seasons.seasonOptions.length > 0 ? (
        <SeasonPicker
          seasons={seasons.seasonPickerOptions}
          busy={watchState.seasonBusy}
          watched={seasons.selectedSeasonWatched}
          onMarkWatched={() => void watchState.markSeasonWatched()}
          value={seasons.selectedSeason ?? null}
          onChange={(number) => seasons.setSeason(number)}
          sort={seasons.episodeSort}
          onSortChange={seasons.setEpisodeSort}
          downloadLabel={downloads.seasonDownloadLabel}
          onDownloadSeason={downloads.downloadSeason}
        />
      ) : onlineEnabled && remoteLoading ? (
        <SeasonPickerSkeleton />
      ) : null}

      {seasons.selectedSeasonRemote.error && (
        <Notice message={seasons.selectedSeasonRemote.error} retry={seasons.selectedSeasonRemote.retry} />
      )}
      {onlineEnabled && remoteMediaType === "tv" && tmdbId != null &&
      seasons.selectedSeasonRemote.loading && !seasons.selectedSeasonRemote.value && !seasons.mergedSeasonEpisodes.length ? (
        <EpisodeListSkeleton count={5} />
      ) : (
        <SeasonEpisodes
          key={`${seasons.selectedSeason}:${seasons.episodeSort}`}
          api={api}
          episodes={seasons.sortedSeasonEpisodes}
          onlineBlocked={onlineBlocked}
          remoteMediaType={remoteMediaType}
          tmdbId={onlineEnabled ? tmdbId : null}
          play={playback.guardedPlay}
          progress={progress}
          overrides={seasons.episodesWatchedOverride}
          onToggleWatched={watchState.toggleEpisodeWatched}
          selecting={selection.selecting}
          selectedIds={selection.selectedIds}
          onToggleSelected={selection.toggle}
          onLongPressEpisode={selection.openEpisodeActions}
          onPlayRemote={playback.playOnlineEpisode}
          onToggleRemoteWatched={(seasonNumber, episodeNumber, watchedState) =>
            void watchState.toggleRemoteEpisode(seasonNumber, episodeNumber, watchedState)
          }
          onLongPressRemoteEpisode={playback.openRemoteEpisodeActions}
          onDownload={downloads.openDownload}
          downloadStateFor={downloads.downloadStateFor}
          downloadProgressFor={downloads.downloadProgressFor}
        />
      )}
    </View>

  );
}
