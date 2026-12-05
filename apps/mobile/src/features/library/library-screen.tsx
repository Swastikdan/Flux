/**
 * The Libraries tab: local titles merged with saved online titles across
 * All/Movies/TV Shows tabs, a Collections tab, and sort/filter options.
 * Tab pages, the options sheet and the collection list live in `components/`.
 */

import { useIsFocused, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import { hasOnlineCatalog } from "@/core/client/watching-mode";
import { familyAllows } from "@/core/content/audience";
import { useHiddenTitles } from "@/core/content/hidden-titles";
import { isReleased } from "@/core/content/release";
import type { ItemCard } from "@/core/library/catalog-api";
import { useResource } from "@/core/resources/use-resource";
import { TitleBrowser } from "@/features/catalog/components/title-browser";
import type { OpenTitle } from "@/features/catalog/types";
import { useCollections } from "@/features/collections/collections-store";
import { prefetchImages } from "@/features/remote/lib/prefetch";
import { remoteWatch, useRemoteProgress } from "@/features/remote/lib/remote-progress";
import { certificationFor, fetchDetail } from "@/features/remote/lib/tmdb";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { parseRemotePublicId, remotePublicId, toItemCard } from "@/features/remote/lib/view";
import { useRemote } from "@/features/remote/remote-provider";
import { triggerHaptic } from "@/shared/lib/haptics";
import { PageHeader } from "@/shared/ui/page-header";
import { SwipePager } from "@/shared/ui/swipe-pager";
import { CollectionList } from "@/features/library/components/collection-list";
import { LibraryHeaderActions } from "@/features/library/components/library-header-actions";
import { LibraryOptionsSheet, SORT_OPTIONS } from "@/features/library/components/library-options-sheet";
import { LibraryTabBar, type LibraryTab } from "@/features/library/components/library-tab-bar";
import { LibraryTitles } from "@/features/library/components/library-titles";
import type { CollectionRow } from "@/features/library/lib/collection-rows";

export function LibraryScreen({
  open,
  play,
}: {
  open: OpenTitle;
  play?: (fileId: number) => void;
}) {
  const router = useRouter();
  const { api, runtime, preferences } = useClient();
  const { isHidden } = useHiddenTitles();
  const { saved } = useRemote();
  const focused = useIsFocused();
  const remoteProgress = useRemoteProgress(focused);
  const remoteNavigation = useRemoteNavigation();
  const online = hasOnlineCatalog(preferences.mode, preferences.source);
  const [activeTab, setActiveTab] = useState<LibraryTab>("all");
  const [sort, setSort] = useState("added");
  const [genre, setGenre] = useState<string>();
  const [maxRuntime, setMaxRuntime] = useState<number>();
  const [unwatched, setUnwatched] = useState(false);
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [sheet, setSheet] = useState<"sort" | "filter" | null>(null);
  const [collection, setCollection] = useState<{
    name: string;
    items: ItemCard[];
  } | null>(null);
  const [libraryRevision, updateCollections] = useState(0);
  useEffect(
    () => runtime.subscribe(() => updateCollections((n) => n + 1)),
    [runtime],
  );
  const automaticCollections = api.collections();
  const customCollections = useCollections();
  // One scan for tab availability instead of three paginated queries that each
  // sort the whole library.
  const counts = api.counts();
  // Saved online titles join the local grids; a downloaded copy wins and the
  // online duplicate is not shown twice. Read the TMDB index inside the memo:
  // a merged catalog can return a fresh Map each render, and using that
  // identity as a dependency would keep resource keys changing forever.
  const savedOnline = React.useMemo(() => {
    void remoteProgress;
    void libraryRevision;
    if (!online) return [];
    const localByTmdb = api.titlesByTmdb();
    return saved
      .filter((entry) => {
        const publicId = remotePublicId(
          entry.title.mediaType,
          entry.title.tmdbId,
        );
        return (
          !localByTmdb.has(
            `${entry.title.mediaType}:${entry.title.tmdbId}`,
          ) &&
          !isHidden(publicId) &&
          isReleased(entry.title.releaseDate) &&
          familyAllows(
            certificationFor(entry.title, preferences.familyRegion),
            preferences.familyLevel,
            preferences.familyBlockUnrated,
          )
        );
      })
      .map((entry) =>
        toItemCard(
          entry.title,
          undefined,
          remoteWatch(entry.title.mediaType, entry.title.tmdbId),
        ),
      );
  }, [
    api,
    isHidden,
    libraryRevision,
    online,
    preferences.familyBlockUnrated,
    preferences.familyLevel,
    preferences.familyRegion,
    remoteProgress,
    saved,
  ]);
  React.useEffect(() => {
    prefetchImages(
      savedOnline.flatMap((item) => [item.poster, item.backdrop]),
      18,
    );
  }, [savedOnline]);
  // Automatic collections merge the local TMDB metadata with the saved online
  // catalog. Local collections only include titles on this device; online
  // collections include the saved titles in the group.
  const automaticCollectionRows = React.useMemo<CollectionRow[]>(() => {
    const groups = new Map<
      number,
      { name: string; poster: string | null; items: ItemCard[] }
    >();
    for (const entry of automaticCollections) {
      groups.set(entry.id, {
        name: entry.name,
        poster: entry.poster,
        items: api.collectionItems(entry.id),
      });
    }
    if (online) {
      const savedCards = new Map(savedOnline.map((item) => [item.publicId, item]));
      for (const entry of saved) {
        if (entry.title.mediaType !== "movie" || !entry.title.collection) continue;
        const card = savedCards.get(
          remotePublicId(entry.title.mediaType, entry.title.tmdbId),
        );
        if (!card) continue;
        const group = groups.get(entry.title.collection.id) ?? {
          name: entry.title.collection.name,
          poster: null,
          items: [],
        };
        if (!group.items.some((item) => item.publicId === card.publicId)) {
          group.items.push(card);
        }
        group.poster ||= card.poster;
        groups.set(entry.title.collection.id, group);
      }
    }
    return [...groups.entries()]
      .map(([id, group]) => ({
        key: `automatic-${id}`,
        kind: "automatic" as const,
        id,
        name: group.name,
        count: group.items.length,
        poster: group.poster,
        items: group.items,
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [api, automaticCollections, online, saved, savedOnline]);
  const collectionRows = React.useMemo<CollectionRow[]>(
    () => [
      ...automaticCollectionRows,
      ...customCollections.map((entry) => ({
        key: `custom-${entry.id}`,
        kind: "custom" as const,
        id: entry.id,
        name: entry.name,
        count: entry.titleIds.length,
        poster: null,
        titleIds: entry.titleIds,
      })),
    ],
    [automaticCollectionRows, customCollections],
  );
  const libraryEmpty =
    preferences.familyLevel === "off" &&
    counts.movie + counts.series === 0 &&
    savedOnline.length === 0;
  const hybrid = preferences.mode === "hybrid" && online;
  const offlineFilter = hybrid && offlineOnly;
  const remoteMetadata = useResource(async (signal) => {
    if (offlineFilter || (!genre && !maxRuntime)) return null;
    const queue = savedOnline.filter((item) => !unwatched || !item.watch?.played);
    const details = new Map<string, ItemCard>();
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length && !signal.aborted) {
        const item = queue.shift()!;
        const identity = parseRemotePublicId(item.publicId);
        if (!identity) continue;
        try {
          const detail = await fetchDetail(identity.mediaType, identity.tmdbId, signal);
          details.set(item.publicId, { ...item, genres: detail.genres, runtime: detail.runtime });
        } catch {
          // A saved title can still match with the metadata already on hand.
        }
      }
    }));
    return details;
  }, [savedOnline, offlineFilter, Boolean(genre || maxRuntime), unwatched]);
  const visibleOnline = offlineFilter ? [] : savedOnline
    .filter((item) => !unwatched || !item.watch?.played)
    .map((item) => {
      const detail = remoteMetadata.value?.get(item.publicId);
      return detail ? { ...item, genres: detail.genres, runtime: detail.runtime } : item;
    });
  const savedOnlineFor = (tab: LibraryTab) => {
    if (tab === "all") return visibleOnline;
    if (tab === "movie") {
      return visibleOnline.filter((item) => item.kind !== "series");
    }
    if (tab === "series") {
      return visibleOnline.filter((item) => item.kind === "series");
    }
    return [];
  };
  const openAny: OpenTitle = (id) => {
    const publicId = String(id);
    if (offlineFilter) {
      if (!publicId.startsWith("remote:")) {
        router.push({ pathname: "/item/[id]", params: { id: publicId, offline: "1" } });
      }
      return;
    }
    const entry = saved.find(
      (candidate) =>
        remotePublicId(
          candidate.title.mediaType,
          candidate.title.tmdbId,
        ) === publicId,
    );
    if (entry) {
      remoteNavigation.open(entry.title);
      return;
    }
    if (publicId.startsWith("remote:")) return;
    open(publicId);
  };
  // Collections are part of the library rather than a separate destination.
  // Keeping the tab available even when the list is empty gives the page a
  // place to explain automatic TMDB groups and to create the first custom one.
  const libraryTabs = React.useMemo<LibraryTab[]>(
    () => ["all", "movie", "series", "collection"],
    [],
  );
  if (!libraryTabs.includes(activeTab)) setActiveTab("all");
  const showLibTabs = libraryTabs.length > 1;
  function switchTab(next: LibraryTab, haptic = true) {
    if (next === activeTab) return;
    if (haptic) triggerHaptic("selection");
    setActiveTab(next);
  }
  function reset(nextSort: string, nextUnwatched: boolean) {
    setSort(nextSort);
    setUnwatched(nextUnwatched);
  }
  const sortLabel = SORT_OPTIONS.find(([key]) => key === sort)?.[1] || "Name";
  const filterCount = [genre, activeTab !== "series" && maxRuntime, unwatched, offlineFilter].filter(Boolean).length;
  return (
    <View className="flex-1 gap-0">
      <PageHeader
        title="Libraries"
        right={
          <LibraryHeaderActions
            online={online}
            showSort={activeTab !== "collection"}
            sort={sort}
            sortLabel={sortLabel}
            filterCount={filterCount}
            setSheet={setSheet}
          />
        }
      />

      <TitleBrowser
        title={collection?.name ?? null}
        items={collection?.items ?? []}
        close={() => setCollection(null)}
        open={open}
        play={play}
      />
      {showLibTabs && (
        <LibraryTabBar
          libraryTabs={libraryTabs}
          activeTab={activeTab}
          switchTab={switchTab}
        />
      )}

      <SwipePager
        pageKeys={libraryTabs}
        index={Math.max(0, libraryTabs.indexOf(activeTab))}
        onChange={(index) => switchTab(libraryTabs[index]!)}
        renderPage={(index) =>
          libraryTabs[index] === "collection" ? (
            <CollectionList
              collectionRows={collectionRows}
              setCollection={setCollection}
            />
          ) : (
            <LibraryTitles
              key={`${libraryTabs[index]}-${sort}-${unwatched}-${genre}-${maxRuntime}`}
              tab={libraryTabs[index] as "all" | "movie" | "series"}
              sort={sort}
              unwatched={unwatched}
              genre={genre}
              maxRuntime={libraryTabs[index] === "series" ? undefined : maxRuntime}
              loadingOnline={remoteMetadata.loading && !offlineFilter}
              open={openAny}
              play={play}
              onlineItems={savedOnlineFor(libraryTabs[index]!)}
              emptyLibrary={libraryEmpty}
              onAddFolder={() => router.push("/settings/folders")}
            />
          )
        }
      />

      <LibraryOptionsSheet
        sheet={sheet}
        setSheet={setSheet}
        sort={sort}
        reset={reset}
        genre={genre}
        setGenre={setGenre}
        maxRuntime={maxRuntime}
        setMaxRuntime={setMaxRuntime}
        unwatched={unwatched}
        setUnwatched={setUnwatched}
        setOfflineOnly={setOfflineOnly}
        showRuntime={activeTab !== "series"}
        hybrid={hybrid}
        offlineFilter={offlineFilter}
      />
    </View>
  );
}
