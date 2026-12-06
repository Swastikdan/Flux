import React, { useState } from "react";
import { useIsFocused } from "expo-router";
import {
  FlatList,
  Text,
  View,
} from "react-native";
import { useAppLayout } from "@/shared/hooks/use-app-layout";
import { useClient } from "@/core/client/client-provider";
import { hasOnlineCatalog } from "@/core/client/watching-mode";
import { usePlayCard } from "@/shared/hooks/use-play-card";
import type { HomePayload, ItemCard } from "@/core/library/catalog-api";
import { useResource } from "@/core/resources/use-resource";
import { useOnline } from "@/shared/hooks/use-online";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import {
  AlertCircle,
  Search as SearchIcon,
  WifiOff,
} from "@/shared/ui/icons";
import { Card } from "@/shared/ui/media-card";
import { Notice } from "@/shared/ui/notice";
import { PageHeader } from "@/shared/ui/page-header";
import { PageState } from "@/shared/ui/page-state";
import { Reveal } from "@/shared/ui/reveal";
import {
  SearchHomeSkeleton,
  SearchResultRowsSkeleton,
  SearchResultsSkeleton,
  PendingCanvas,
} from "@/shared/ui/skeleton";
import { useLoadingPhase } from "@/shared/hooks/use-deferred-loading";
import { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import { OpenTitle } from "@/features/catalog/types";
import { useRemoteHome } from "@/features/remote/lib/use-remote-home";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { useRemoteSearch } from "@/features/remote/lib/use-remote-search";
import { prefetchDetails, prefetchImages } from "@/features/remote/lib/prefetch";
import { prefetchTitleCards, useTitleIntent } from "@/features/catalog/hooks/use-title-prefetch";
import {
  remoteWatch,
  useRemoteProgress,
} from "@/features/remote/lib/remote-progress";
import {
  remoteTitleFromCard,
  useRemoteTitleActions,
} from "@/features/remote/hooks/use-remote-title-actions";
import { toItemCard } from "@/features/remote/lib/view";
import type { RemoteTitle } from "@/features/remote/lib/tmdb";

import { SearchField } from "@/features/search/components/search-field";
import { SearchLanding } from "@/features/search/components/search-landing";
import { SearchResult } from "@/features/search/components/search-result";
import { buildResultRows, type ResultRow } from "@/features/search/lib/result-rows";

export function SearchScreen({
  open,
  play,
}: {
  open: OpenTitle;
  play: (fileId: number) => void;
}) {
  const connected = useOnline();
  const { api, preferences } = useClient();
  const titleIntent = useTitleIntent();
  const titleActions = useTitleActions();
  const { width } = useAppLayout();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const onlineMode = hasOnlineCatalog(preferences.mode, preferences.source);
  const remoteNavigation = useRemoteNavigation();
  const remoteActions = useRemoteTitleActions();
  const focused = useIsFocused();
  const remoteProgress = useRemoteProgress(focused);
  const onlineHome = useRemoteHome(onlineMode);
  const onlineResult = useRemoteSearch(debounced, onlineMode);
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const homeData = useResource<HomePayload | null>(
    (signal, publish) => (!debounced ? api.home(signal, publish) : Promise.resolve(null)),
    [api, debounced],
  );
  const data = useResource<{ titles: ItemCard[]; episodes: ItemCard[] }>(
    (signal, publish) =>
      debounced
        ? api.search(debounced, signal, publish)
        : Promise.resolve({ titles: [], episodes: [] }),
    [api, debounced],
  );
  const handlePlay = usePlayCard(play, open);
  // Responsive grid config for search results and the landing shelves.
  const available = width - 40;
  const gridColumns = Math.max(2, Math.floor(available / 150));
  const gridCardWidth = Math.floor(
    (available - 12 * (gridColumns - 1)) / gridColumns,
  );
  const homeRows = React.useMemo(
    () =>
      (homeData.value?.rows ?? [])
        .map((row) => ({
          ...row,
          items:
            row.key === "continue"
              ? row.items.filter((item) => item.watch?.position && !item.watch?.played)
              : row.items,
        }))
        .filter((row) => row.items.length > 0),
    [homeData.value],
  );
  const continueRow = homeRows.find((row) => row.key === "continue");
  const localTitles = homeRows.find((row) => row.key === "titles")?.items ?? [];
  const onlineTrendingRow =
    onlineHome.rows.find((row) => row.key === "trending-day") ??
    onlineHome.rows[0];
  const onlineTrending = onlineTrendingRow?.items.slice(0, 20) ?? [];
  const localByTmdb = api.titlesByTmdb();
  const onlineCards = React.useMemo(
    () => {
      void remoteProgress;
      return (onlineResult.value ?? [])
        .filter(
          (title) =>
            !localByTmdb.has(`${title.mediaType}:${title.tmdbId}`),
        )
        .map((title) => ({
          title,
          item: toItemCard(
            title,
            undefined,
            remoteWatch(title.mediaType, title.tmdbId),
          ),
        }));
    },
    [localByTmdb, onlineResult.value, remoteProgress],
  );
  const onlineByPublicId = React.useMemo(
    () =>
      new Map<string, RemoteTitle>(
        onlineCards.map((entry) => [entry.item.publicId, entry.title]),
      ),
    [onlineCards],
  );
  React.useEffect(() => {
    prefetchImages(
      onlineCards.flatMap((entry) => [
        entry.item.poster,
        entry.item.backdrop,
      ]),
      24,
    );
    prefetchDetails(
      onlineCards.map((entry) => entry.title),
      6,
    );
  }, [onlineCards]);
  React.useEffect(() => {
    prefetchImages(
      [
        ...(data.value?.titles ?? []),
        ...(data.value?.episodes ?? []),
      ].flatMap((item) => [item.poster, item.backdrop]),
      24,
    );
  }, [data.value]);
  const onlineItems = React.useMemo(
    () => onlineCards.map((entry) => entry.item),
    [onlineCards],
  );
  const searching = Boolean(debounced);
  const localPending = searching && data.loading;
  const onlinePending = searching && onlineMode && onlineResult.loading;
  const pending = localPending || onlinePending;
  const resultRows = React.useMemo(
    () =>
      buildResultRows(
        [...(data.value?.titles ?? []), ...onlineItems],
        data.value?.episodes ?? [],
        pending,
      ),
    [data.value, onlineItems, pending],
  );
  const openItem = React.useCallback(
    (item: ItemCard) => {
      if (item.kind === "episode" && item.fileId != null) play(item.fileId);
      else open(item.publicId);
    },
    [play, open],
  );
  const prefetchRows = useEventCallback(
    ({ viewableItems }: { viewableItems: { item?: ResultRow | null }[] }) => {
      const items: ItemCard[] = [];
      for (const token of viewableItems) {
        if (token.item?.kind === "result") items.push(token.item.item);
      }
      if (items.length) prefetchTitleCards(items, api);
    },
  );
  const resultViewability = React.useMemo(
    () => ({ itemVisiblePercentThreshold: 40 }),
    [],
  );
  const renderLandingCard = (item: ItemCard) => {
    const remote = item.publicId.startsWith("remote:");
    return (
      <Card
        key={item.publicId}
        width={gridCardWidth}
        item={item}
        onPressIn={() => titleIntent(item)}
        api={api}
        online={remote}
        onPress={() => {
          if (!remote) {
            openItem(item);
            return;
          }
          const remoteTitle = onlineByPublicId.get(item.publicId);
          if (remoteTitle) remoteNavigation.open(remoteTitle);
          else onlineHome.open(item.publicId);
        }}
        onLongPress={() => {
          if (!remote) {
            titleActions(item, {
              play: () => handlePlay(item),
              onChanged: homeData.retry,
            });
            return;
          }
          remoteActions(item, {
            play: () => {
              const remoteTitle = onlineByPublicId.get(item.publicId);
              if (remoteTitle) remoteNavigation.play(remoteTitle);
              else onlineHome.play(item);
            },
            onChanged: onlineHome.data.retry,
          });
        }}
      />
    );
  };

  // Search states are tracked per source. The local catalog usually answers
  // first; the online catalog then streams in behind it. Neither source may
  // take over the screen while the other is still resolving, and a failure in
  // one source must not hide results from the other.
  const localError = searching ? data.error : null;
  const onlineError = searching && onlineMode ? onlineResult.error : null;
  const hasResults = resultRows.some((row) => row.kind !== "pending");
  const homeLoading = homeData.loading || onlineHome.data.loading;
  const localHomeError = homeData.error;
  const onlineHomeError = onlineHome.data.error;
  const homeError = localHomeError || onlineHomeError;
  // Skeletons only appear for loads that take a moment; a cached landing or
  // a fast match goes straight from the canvas to content.
  const searchPhase = useLoadingPhase(
    searching
      ? !hasResults && pending
      : !(continueRow || localTitles.length || onlineTrending.length) && homeLoading,
  );

  let content: React.ReactNode;
  let phase = "ready";
  if (!searching) {
    const hasHomeContent = Boolean(
      continueRow || localTitles.length || onlineTrending.length,
    );
    if (!hasHomeContent && homeLoading) {
      content = searchPhase === "loading" ? <SearchHomeSkeleton /> : <PendingCanvas />;
      phase = searchPhase === "loading" ? "loading" : "pending";
    } else if (!hasHomeContent && homeError) {
      content = (
        <PageState
          icon={connected ? AlertCircle : WifiOff}
          title={connected ? "Couldn't load search" : "You're offline"}
          message={
            connected
              ? homeError
              : "Connect to the internet to search online. Your local library is still available."
          }
          onAction={() => {
            homeData.retry();
            onlineHome.data.retry();
          }}
        />
      );
    } else {
      content = (
        <SearchLanding
          continueRow={continueRow}
          localTitles={localTitles}
          onlineTrending={onlineTrending}
          onlineTrendingTitle={onlineTrendingRow?.title}
          renderLandingCard={renderLandingCard}
          open={open}
          handlePlay={handlePlay}
          homeRetry={homeData.retry}
          onlineHomeRetry={onlineHome.data.retry}
          localHomeError={localHomeError}
          onlineHomeError={onlineHomeError}
          hasHomeContent={hasHomeContent}
          onlineMode={onlineMode}
          homeLoading={homeLoading}
        />
      );
    }
  } else if (hasResults) {
    // Keep the results that are ready and show skeleton rows for the source
    // that is still loading. No spinners: the placeholders match the grid.
    const footer =
      localError || onlineError ? (
        <View className="gap-3">
          {localError && (
            <View className="px-5">
              <Notice message={localError} retry={data.retry} />
            </View>
          )}
          {onlineError && (
            <View className="px-5">
              <Notice message={onlineError} retry={onlineResult.retry} />
            </View>
          )}
        </View>
      ) : null;
    content = (
      <FlatList
        className="flex-1"
        data={resultRows}
        keyExtractor={(row) => row.key}
        onViewableItemsChanged={prefetchRows}
        viewabilityConfig={resultViewability}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        updateCellsBatchingPeriod={40}
        windowSize={5}
        renderItem={({ item: row }) => {
          if (row.kind === "header") {
            return (
              <Text className="px-5 font-archivo-bold text-[16px] text-foreground tracking-[-0.3px]">
                {row.title}
              </Text>
            );
          }
          if (row.kind === "pending") {
            return <SearchResultRowsSkeleton rows={2} />;
          }
          const item = row.item;
          const remote = item.publicId.startsWith("remote:");
          const remoteTitle = onlineByPublicId.get(item.publicId);
          return (
            <SearchResult
              item={item}
              api={api}
              online={remote}
              onPress={() =>
                remote
                  ? remoteTitle && remoteNavigation.open(remoteTitle)
                  : openItem(item)
              }
              onLongPress={() =>
                remote
                  ? remoteActions(item, {
                      play: () => {
                        const title =
                          remoteTitle ?? remoteTitleFromCard(item);
                        if (title) remoteNavigation.play(title);
                      },
                      onChanged: onlineResult.retry,
                    })
                  : titleActions(item, {
                      play: () => handlePlay(item),
                      onChanged: data.retry,
                    })
              }
            />
          );
        }}
        ListFooterComponent={footer}
        contentContainerStyle={{ paddingBottom: 32, gap: 6 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      />
    );
  } else if (pending) {
    // An empty local match (or an empty online match) is not "no results"
    // until the other source has answered too.
    content = searchPhase === "loading" ? <SearchResultsSkeleton /> : <PendingCanvas />;
    phase = searchPhase === "loading" ? "loading" : "pending";
  } else if (localError || onlineError) {
    const offline = !connected && onlineMode;
    content = (
      <PageState
        icon={offline ? WifiOff : AlertCircle}
        title={offline ? "You're offline" : "Couldn't search"}
        message={
          offline
            ? "Connect to the internet to search online. Your local library is still available."
            : (localError ?? onlineError ?? "Could not load results.")
        }
        onAction={() => {
          data.retry();
          onlineResult.retry();
        }}
      />
    );
  } else {
    content = (
      <PageState
        icon={SearchIcon}
        title="No results"
        message={
          preferences.familyLevel !== "off"
            ? `Nothing matched “${debounced}”. Some titles may be hidden by Kids & family mode.`
            : `Nothing matched “${debounced}”. Try a different title or episode.`
        }
      />
    );
  }
  return (
    <View className="flex-1 gap-3.5">
      <PageHeader title="Search" />

      <SearchField
        query={query}
        setQuery={setQuery}
        placeholder={
          onlineMode
            ? "Your library or the online catalog"
            : "Movies, shows and episodes"
        }
      />

      <Reveal phase={phase}>{content}</Reveal>
    </View>
  );
}
