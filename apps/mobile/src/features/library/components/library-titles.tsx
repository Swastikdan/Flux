/**
 * One Library tab's title grid: paged local titles from the catalog with
 * saved online titles interleaved (one online after every three local),
 * card actions, and empty/error states.
 */

import React, { useState } from "react";
import { FlatList, Text, View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard } from "@/core/library/catalog-api";
import { matchesLibraryFilters, type LibraryFilters } from "@/core/library/library-filters";
import { useResource } from "@/core/resources/use-resource";
import { usePlayTitle } from "@/features/catalog/hooks/use-play-title";
import { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import { useTitleIntent, useTitlePrefetch } from "@/features/catalog/hooks/use-title-prefetch";
import type { OpenTitle } from "@/features/catalog/types";
import { remoteTitleFromCard, useRemoteTitleActions } from "@/features/remote/hooks/use-remote-title-actions";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { gridColumns, useAppLayout } from "@/shared/hooks/use-app-layout";
import { useLoadingPhase } from "@/shared/hooks/use-deferred-loading";
import { useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import { AlertCircle, Film } from "@/shared/ui/icons";
import { Card } from "@/shared/ui/media-card";
import { Notice } from "@/shared/ui/notice";
import { PageState } from "@/shared/ui/page-state";
import { Reveal } from "@/shared/ui/reveal";
import { LibraryGridSkeleton, PendingCanvas } from "@/shared/ui/skeleton";

export function LibraryTitles({
  tab,
  sort,
  unwatched,
  genre,
  maxRuntime,
  loadingOnline,
  open,
  play,
  onlineItems = [],
  emptyLibrary,
  onAddFolder,
}: {
  tab: "all" | "movie" | "series";
  sort: string;
  unwatched: boolean;
  genre?: string;
  maxRuntime?: number;
  loadingOnline: boolean;
  open: OpenTitle;
  play?: (fileId: number) => void;
  onlineItems?: ItemCard[];
  emptyLibrary?: boolean;
  onAddFolder?: () => void;
}) {
  const colors = useColors();
  const { api, preferences } = useClient();
  const titleIntent = useTitleIntent();
  const prefetch = useTitlePrefetch();
  const titleActions = useTitleActions();
  const remoteActions = useRemoteTitleActions();
  const remoteNavigation = useRemoteNavigation();
  const playTitle = usePlayTitle(play, (item) => open(item.publicId));
  const { width } = useAppLayout();
  const [extra, setExtra] = useState<ItemCard[]>([]);
  const [more, setMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [end, setEnd] = useState(false);
  const filters: LibraryFilters | undefined = genre || maxRuntime ? { genre, maxRuntime } : undefined;
  const filteredOnlineItems = React.useMemo(
    () => onlineItems.filter((item) => matchesLibraryFilters(item, { genre, maxRuntime })),
    [onlineItems, genre, maxRuntime],
  );
  const data = useResource<{ items: ItemCard[] }>(
    (signal, publish) => api.items(tab, 0, sort, signal, unwatched, filters, publish),
    [api, tab, sort, unwatched, genre, maxRuntime],
  );
  const localItems = React.useMemo(
    () => [...(data.value?.items ?? []), ...extra],
    [data.value?.items, extra],
  );
  const items = React.useMemo(() => {
    if (!filteredOnlineItems.length) return localItems;
    if (!localItems.length) return filteredOnlineItems;
    const merged: ItemCard[] = [];
    let localIndex = 0;
    let onlineIndex = 0;
    while (localIndex < localItems.length || onlineIndex < filteredOnlineItems.length) {
      for (let step = 0; step < 3 && localIndex < localItems.length; step += 1) {
        merged.push(localItems[localIndex++]!);
      }
      if (onlineIndex < filteredOnlineItems.length)
        merged.push(filteredOnlineItems[onlineIndex++]!);
    }
    return merged;
  }, [localItems, filteredOnlineItems]);
  const { columns, cardWidth } = gridColumns(width);
  async function loadMore() {
    if (
      more ||
      end ||
      data.loading ||
      !data.value ||
      data.value.items.length < 60
    )
      return;
    setMore(true);
    setMoreError("");
    try {
      const result = await api.items(
        tab,
        localItems.length,
        sort,
        undefined,
        unwatched,
        filters,
      );
      setExtra((prev) => [
        ...prev,
        ...result.items.filter((item) => !localItems.some((i) => i.id === item.id)),
      ]);
      setEnd(result.items.length < 60);
    } catch (e) {
      setMoreError(
        e instanceof Error ? e.message : "Could not load more titles.",
      );
    } finally {
      setMore(false);
    }
  }
  const loadingGrid = !items.length && (data.loading || loadingOnline);
  const gridPhase = useLoadingPhase(loadingGrid);
  return (
    <Reveal phase={gridPhase !== "done" ? gridPhase : data.error ? "state" : "ready"}>
      {gridPhase === "pending" ? (
      <PendingCanvas />
    ) : gridPhase === "loading" ? (
      <LibraryGridSkeleton />
    ) : data.error ? (
      <PageState
        icon={AlertCircle}
        title="Couldn't load your library"
        message={data.error}
        onAction={data.retry}
      />
    ) : (
      <FlatList
        key={`${columns}-${tab}`}
        data={items}
        numColumns={columns}
        keyExtractor={(item) => item.publicId}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        updateCellsBatchingPeriod={40}
        windowSize={5}
        {...prefetch}
        columnWrapperStyle={{ gap: 12 }}
        contentContainerStyle={{
          flexGrow: 1,
          gap: 12,
          paddingHorizontal: 20,
          paddingBottom: 24,
          paddingTop: 4,
        }}
        renderItem={({ item }) => {
          const isOnline = item.publicId.startsWith("remote:");
          return (
            <Card
              width={cardWidth}
              item={item}
              onPressIn={() => titleIntent(item)}
              api={api}
              online={isOnline}
              onPress={() => {
                open(item.publicId);
              }}
              onLongPress={() =>
                isOnline
                  ? remoteActions(item, {
                      play: () => {
                        const title = remoteTitleFromCard(item);
                        if (title) remoteNavigation.play(title);
                      },
                      onChanged: data.retry,
                    })
                  : titleActions(item, {
                      play: () => playTitle(item),
                      onChanged: data.retry,
                    })
              }
            />
          );
        }}
        onScrollToIndexFailed={() => {}}
        ListEmptyComponent={
          emptyLibrary ? (
            preferences.mode === "online" ? (
              <View className="flex-1 items-center justify-center gap-3 px-6 pb-16">
                <View className="h-16 w-16 items-center justify-center rounded-full bg-surface">
                  <Film size={28} color={colors.brandLight} />
                </View>
                <Text className="text-center font-archivo-bold text-[22px] leading-[28px] text-foreground">
                  No saved titles yet
                </Text>
                <Text className="max-w-[300px] text-center font-archivo-regular text-[14px] leading-[21px] text-muted">
                  Save a movie or show from Search and it will appear here.
                </Text>
              </View>
            ) : (
              <View className="flex-1 items-center justify-center gap-3 px-6 pb-16">
                <View className="h-16 w-16 items-center justify-center rounded-full bg-surface">
                  <Film size={28} color={colors.brandLight} />
                </View>
                <Text className="text-center font-archivo-bold text-[22px] leading-[28px] text-foreground">
                  Your library is empty
                </Text>
                <Text className="max-w-[300px] text-center font-archivo-regular text-[14px] leading-[21px] text-muted">
                  Add a media folder and Flux will bring your movies and shows
                  together here.
                </Text>
                <Button
                  label="Add media folder"
                  primary
                  onPress={() => onAddFolder?.()}
                  className="mt-2 min-w-[170px]"
                />
              </View>
            )
          ) : (
            <Notice message={"No titles match this filter."} />
          )
        }
        ListFooterComponent={
          <View className="gap-3 pt-2">
            {!!moreError && <Notice message={moreError} />}
            {!end && data.value?.items?.length === 60 && (
              <Button
                label={more ? "Loading…" : "Load more"}
                disabled={more}
                onPress={() => void loadMore()}
              />
            )}
          </View>
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.4}
        showsVerticalScrollIndicator={false}
      />
      )}
    </Reveal>
  );
}
