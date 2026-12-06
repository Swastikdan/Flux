/**
 * Title page for local, server and online (TMDB) titles. Data and actions
 * live in `./hooks`; this file wires them together and lays out the hero,
 * summary, tabbed pages (episodes / more like this / details / collection),
 * the ⋯ menu, the bottom action bar and the download sheets.
 */
import { useCollectionAction } from "@/features/collections/use-collection-action";
import { useIsFocused, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SwipePager } from "@/shared/ui/swipe-pager";
import { useClient } from "@/core/client/client-provider";
import { hasOnlineCatalog } from "@/core/client/watching-mode";
import { useServerDownloads } from "@/core/server/server-download-provider";
import { onlineUnavailableKey, useOnlineUnavailable } from "@/core/content/online-unavailable";
import { useOnline } from "@/shared/hooks/use-online";
import { triggerHaptic } from "@/shared/lib/haptics";
import { easings, motion } from "@/shared/theme";
import { Notice } from "@/shared/ui/notice";
import { useLoadingPhase } from "@/shared/hooks/use-deferred-loading";
import { usePushSettled } from "@/shared/navigation/use-push-settled";
import { TitleBrowser } from "@/features/catalog/components/title-browser";
import { TopFade } from "@/features/catalog/components/top-fade";
import { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import { useRemoteProgress } from "@/features/remote/lib/remote-progress";
import { useRemoteTitleActions } from "@/features/remote/hooks/use-remote-title-actions";
import { useRecommendations } from "@/features/remote/lib/use-recommendations";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { AccountSheet } from "@/features/movy/components/account-sheet";
import { QualitySheet } from "@/features/movy/components/quality-sheet";
import { EpisodeSelectionBar } from "@/features/title/components/episode-selection-bar";
import { MovieCollection } from "@/features/title/components/movie-collection";
import { TitleBackButton } from "@/features/title/components/title-back-button";
import { TitleBottomBar, TitleSecondaryActions } from "@/features/title/components/title-bottom-bar";
import { TitleEpisodesPage } from "@/features/title/components/title-episodes-page";
import { TitleDetailsPage, titleRating } from "@/features/title/components/title-details-page";
import { TitleFactLine } from "@/features/title/components/title-facts";
import { TitleHero } from "@/features/title/components/title-hero";
import { TitleErrorView, TitleLoadingView } from "@/features/title/components/title-load-state";
import { TitleMenu } from "@/features/title/components/title-menu";
import { TitleMorePage } from "@/features/title/components/title-more-page";
import { TitleSummary } from "@/features/title/components/title-summary";
import { TitleTabs } from "@/features/title/components/title-tabs";
import { useEpisodeSelection } from "@/features/title/hooks/use-episode-selection";
import { usePersonTitles } from "@/features/title/hooks/use-person-titles";
import { useTitleDownloads } from "@/features/title/hooks/use-title-downloads";
import { useTitlePlayback } from "@/features/title/hooks/use-title-playback";
import { useTitleSeasons } from "@/features/title/hooks/use-title-seasons";
import { useTitleWatched } from "@/features/title/hooks/use-title-watched";
import { useTitleWatchlist } from "@/features/title/hooks/use-title-watchlist";
import { titlePlaybackBlock, titleTabs, type DetailTab } from "@/features/title/lib/title-page";
import { useMediaTitle, type MediaTitleInput } from "@/features/title/lib/use-media-title";
import { usePageInset } from "@/shared/hooks/use-app-layout";

const CONTENT_ENTER = FadeIn.duration(motion.duration.fast)
  .easing(easings.out)
  .reduceMotion(ReduceMotion.System);

export function TitleScreen({
  input,
  offlineOnly = false,
  autoPlay = false,
  autoSeason = null,
  autoEpisode = null,
  back,
  play,
}: {
  input: MediaTitleInput;
  offlineOnly?: boolean;
  autoPlay?: boolean;
  autoSeason?: number | null;
  autoEpisode?: number | null;
  back: () => void;
  play: (fileId: number) => void;
}) {
  const titleActions = useTitleActions();
  const addToCollection = useCollectionAction();
  const remoteActions = useRemoteTitleActions();
  const { api, progress, preferences } = useClient();
  const serverDownloads = useServerDownloads();
  const remoteNavigation = useRemoteNavigation();
  const insets = useSafeAreaInsets();
  const { inset: pageInset } = usePageInset();
  const onlineEnabled =
    !offlineOnly &&
    preferences.mode !== "local" &&
    (input.source === "remote" ||
      hasOnlineCatalog(preferences.mode, preferences.source));
  const media = useMediaTitle(input, api, onlineEnabled);
  const detail = media.detail;
  const item = detail?.item ?? null;
  const alternateSource = item ? api.alternateSource?.(item) ?? null : null;
  const tmdbId = media.tmdbId;
  const remoteMediaType = media.mediaType;
  const remoteDetail = media.remoteDetail;
  // Marked "online playback unavailable": only local or downloaded files play.
  const onlineUnavailable = useOnlineUnavailable();
  const onlineBlocked = onlineUnavailable.isUnavailable(remoteMediaType, tmdbId);
  const { blocked: playbackBlocked, message: playbackBlockedMessage } = titlePlaybackBlock({
    detail,
    remoteDetail,
    isOffline: media.isOffline,
    preferences,
  });
  const focused = useIsFocused();
  // Episodes, recommendations and the pager mount after the slide, so the
  // page starts moving as soon as the artwork and title are ready.
  const pushSettled = usePushSettled();
  const remoteProgress = useRemoteProgress(focused);
  const { push } = useRouter();
  const online = useOnline();
  const [personName, setPersonName] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>("episodes");
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [descriptionOverflows, setDescriptionOverflows] = useState(false);
  const [actionError, setActionError] = useState("");

  const seasons = useTitleSeasons({
    detail,
    remoteDetail,
    onlineEnabled,
    progress,
    remoteProgress,
    remoteMediaType,
    tmdbId,
  });
  const { seasonOptions, selectedSeason, mergedSeasonEpisodes, localSeasonEpisodes } = seasons;
  const watchState = useTitleWatched({
    api,
    progress,
    detail,
    remoteDetail,
    remoteMediaType,
    tmdbId,
    onlineEnabled,
    isOffline: media.isOffline,
    remoteProgress,
    seasons,
    retry: media.retry,
    setActionError,
  });
  const selection = useEpisodeSelection({
    api,
    progress,
    titleActions,
    episodeCount: detail?.episodes?.length ?? 0,
    localSeasonEpisodes,
    setEpisodesWatchedOverride: seasons.setEpisodesWatchedOverride,
    retry: media.retry,
    back,
    setActionError,
  });
  const downloads = useTitleDownloads({
    item,
    remoteDetail,
    remoteMediaType,
    tmdbId,
    isOffline: media.isOffline,
    selectedSeason,
    mergedSeasonEpisodes,
    playbackBlocked,
    playbackBlockedMessage,
    setActionError,
  });
  const watchlist = useTitleWatchlist({
    api,
    item,
    remoteDetail,
    isOffline: media.isOffline,
    setActionError,
  });

  const canRecommend =
    onlineEnabled && online && tmdbId != null && remoteMediaType != null;
  const collectionId =
    remoteMediaType === "movie" ? (remoteDetail?.collection?.id ?? null) : null;
  const hasCollection = collectionId != null;
  const hasEpisodes = Boolean(
    item?.kind === "series" ||
      detail?.episodes?.length ||
      seasonOptions.length,
  );
  // Series start on Episodes; only request recommendations when that page is
  // actually shown. Movies default to the recommendations page, so they keep
  // the eager fetch that makes the first tab feel complete.
  const recommendationsEnabled =
    canRecommend && (detailTab === "more" || !hasEpisodes);
  // Cast photos are below the fold on a series page; decode them only when
  // Details is the visible page (or it is the only page).
  const detailsVisible =
    detailTab === "details" || (!hasEpisodes && !canRecommend);
  const recommendations = useRecommendations({
    api,
    mediaType: remoteMediaType,
    tmdbId,
    online: onlineEnabled,
    enabled: recommendationsEnabled,
  });
  const personTitles = usePersonTitles(api, detail?.cast);
  const playback = useTitlePlayback({
    detail,
    remoteDetail,
    remoteMediaType,
    tmdbId,
    onlineEnabled,
    onlineBlocked,
    isOffline: media.isOffline,
    hasEpisodes,
    playbackBlocked,
    playbackBlockedMessage,
    progress,
    seasons,
    watched: watchState,
    autoPlay,
    autoSeason,
    autoEpisode,
    play,
    setActionError,
  });
  const titlePhase = useLoadingPhase(media.loading && !detail);

  // Local detail renders at once; the cast and season sections show their own
  // placeholders while the online detail catches up.
  if (titlePhase !== "done" && !detail) {
    const preview = media.preview;
    return (
      <TitleLoadingView
        pending={titlePhase === "pending"}
        preview={preview}
        series={(media.mediaType ?? (preview?.kind === "series" ? "tv" : null)) === "tv"}
        back={back}
      />
    );
  }
  if (!detail || !item) {
    return (
      <TitleErrorView
        offline={!online && input.source === "remote"}
        error={media.error}
        retry={media.retry}
        back={back}
      />
    );
  }

  const overview =
    detail.metadata?.overview ||
    item.overview ||
    "No synopsis is available.";
  const tabOptions = titleTabs({ hasEpisodes, canRecommend, hasCollection });
  const activeTab = tabOptions.some((tab) => tab.key === detailTab)
    ? detailTab
    : (tabOptions[0]?.key ?? "details");

  function changeTab(next: DetailTab) {
    if (next !== "episodes" && selection.selecting) selection.end();
    setMenuOpen(false);
    setDetailTab(next);
  }

  const tabIndex = Math.max(
    0,
    tabOptions.findIndex((tab) => tab.key === activeTab),
  );

  const renderTabPage = (key: DetailTab) => {
    if (key === "episodes")
      return (
        <TitleEpisodesPage
          api={api}
          progress={progress}
          onlineEnabled={onlineEnabled}
          remoteLoading={media.remoteLoading}
          remoteMediaType={remoteMediaType}
          tmdbId={tmdbId}
          onlineBlocked={onlineBlocked}
          seasons={seasons}
          watchState={watchState}
          selection={selection}
          downloads={downloads}
          playback={playback}
        />
      );
    if (key === "more")
      return (
        <TitleMorePage
          api={api}
          recommendations={recommendations}
          enabled={recommendationsEnabled}
          titleActions={titleActions}
          remoteActions={remoteActions}
        />
      );
    if (key === "collection")
      return collectionId != null ? (
        <MovieCollection
          collectionId={collectionId}
          api={api}
          onSelect={(title) => remoteNavigation.open(title)}
          onLongPress={(item, title) =>
            remoteActions(item, {
              play: () => remoteNavigation.play(title),
              onChanged: media.retry,
            })
          }
        />
      ) : null;
    return (
      <TitleDetailsPage
        detail={detail}
        api={api}
        seasonCount={hasEpisodes ? seasonOptions.length : 0}
        remoteLoading={media.remoteLoading}
        loadImages={detailsVisible}
        onSelectPerson={setPersonName}
      />
    );
  };
  const singlePage = tabOptions.length <= 1;

  const titleSecondaryActions = (
    <TitleSecondaryActions
      detail={detail}
      online={online}
      movieDownload={
        !media.isOffline &&
        remoteMediaType === "movie" &&
        remoteDetail &&
        tmdbId != null
          ? {
              state: downloads.downloadStateFor(null, null),
              progress: downloads.downloadProgressFor(null, null),
              onPress: () => downloads.openDownload(null, null),
            }
          : null
      }
      setActionError={setActionError}
    />
  );
  return (
    // The loading view already painted the tapped card's hero; fading the page
    // in again would blink that artwork.
    <Animated.View entering={media.preview ? undefined : CONTENT_ENTER} className="flex-1 bg-background">
      <TopFade />
      <TitleBackButton onPress={back} />

      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingBottom: insets.bottom + 116 }}
        showsVerticalScrollIndicator={false}
      >
        <TitleHero item={item} logo={detail.logo ?? item.logo} />

        <View className="gap-[18px] px-5 pt-5" style={{ paddingHorizontal: pageInset }}>
          {!!actionError && <Notice message={actionError} />}
          {!!downloads.stoppedDownloadMessage && <Notice message={downloads.stoppedDownloadMessage} />}
          {!!serverDownloads.error && <Notice message={serverDownloads.error} />}
          {playbackBlocked && <Notice message={playbackBlockedMessage} />}

          <TitleFactLine
            item={item}
            detail={detail}
            online={onlineEnabled}
            isOffline={media.isOffline}
          />

          <TitleSummary
            alternateSource={alternateSource}
            rating={titleRating(detail)}
            watchlisted={watchlist.watchlisted}
            watchlistBusy={watchlist.watchlistBusy}
            onToggleWatchlist={() => void watchlist.toggleWatchlist()}
            overview={overview}
            expanded={descriptionExpanded}
            onExpandedChange={setDescriptionExpanded}
            overflows={descriptionOverflows}
            onOverflowsChange={setDescriptionOverflows}
          />

          {!singlePage && (
            <TitleTabs
              className="mt-1"
              tabs={tabOptions}
              value={activeTab}
              onChange={(key) => changeTab(key as DetailTab)}
            />
          )}

          {!pushSettled ? null : singlePage ? (
            renderTabPage(activeTab)
          ) : (
            <SwipePager
              autoHeight
              pageKeys={tabOptions.map((tab) => tab.key)}
              index={tabIndex}
              onChange={(index) => {
                const next = tabOptions[index]?.key;
                if (!next) return;
                triggerHaptic("selection");
                changeTab(next);
              }}
              renderPage={(index) => {
                const key = tabOptions[index]?.key;
                return key ? renderTabPage(key) : null;
              }}
            />
          )}
        </View>
      </ScrollView>

      <TitleBrowser
        title={personName}
        items={personName ? personTitles(personName) : []}
        close={() => setPersonName(null)}
        open={(id) =>
          push({ pathname: "/item/[id]", params: { id: String(id) } })
        }
        play={playback.guardedPlay}
        onChanged={() => media.retry()}
      />
      <TitleMenu
        open={menuOpen}
        setOpen={setMenuOpen}
        item={item}
        isOffline={media.isOffline}
        isSeriesWatched={watchState.isSeriesWatched}
        remoteSaved={watchlist.remoteSaved}
        canSaveRemote={!media.isOffline && remoteDetail != null}
        onlinePlayback={
          onlineEnabled && remoteMediaType && tmdbId != null
            ? {
                blocked: onlineBlocked,
                toggle: () => {
                  setActionError("");
                  void onlineUnavailable.set(
                    onlineUnavailableKey(remoteMediaType, tmdbId),
                    !onlineBlocked,
                  );
                },
              }
            : null
        }
        onDetails={() => changeTab("details")}
        onToggleWatched={() => void watchState.watched()}
        onToggleSaved={watchlist.toggleSaved}
        onAddToCollection={() => addToCollection(item.publicId)}
        back={back}
        setActionError={setActionError}
      />
      {selection.selecting ? (
        <EpisodeSelectionBar
          pageInset={pageInset}
          selectedCount={selection.selectedCount}
          allSeasonSelected={selection.allSeasonSelected}
          onExit={selection.end}
          onToggleSeason={selection.toggleSeason}
          onFinish={() => void selection.finishSelected()}
          onDelete={selection.deleteSelected}
        />
      ) : (
        <TitleBottomBar
          pageInset={pageInset}
          blockedMessage={playbackBlocked ? playbackBlockedMessage : null}
          onlineUnavailable={onlineBlocked && playback.hybridDisabled}
          label={playback.hybridLabel}
          disabled={playback.hybridDisabled}
          onPlay={playback.playHybrid}
          secondary={titleSecondaryActions}
        />
      )}

      <AccountSheet
        key={downloads.downloadAccountOpen ? "download-account-open" : "download-account-closed"}
        visible={downloads.downloadAccountOpen}
        onClose={downloads.closeAccount}
      />
      <QualitySheet
        key={
          downloads.downloadTarget
            ? `${downloads.downloadTarget.ref.mediaType}:${downloads.downloadTarget.ref.tmdbId}:${downloads.downloadTarget.ref.season ?? 0}:${downloads.downloadTarget.ref.episode ?? 0}`
            : "quality-closed"
        }
        visible={Boolean(downloads.downloadTarget)}
        target={downloads.downloadTarget}
        onClose={downloads.closeQuality}
        onAccount={downloads.switchToAccount}
      />
    </Animated.View>
  );
}
