import { useEffect, useRef } from "react";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import {
  prefetchLocalDetailNow,
  prefetchLocalDetails,
  rememberTitlePreview,
} from "@/core/library/title-prefetch";
import { prefetchDetails, prefetchImages } from "@/features/remote/lib/prefetch";
import { fetchDetail } from "@/features/remote/lib/tmdb";
import { parseRemotePublicId } from "@/features/remote/lib/view";
import { useEventCallback } from "@/shared/hooks/use-event-callback";

/**
 * Warm the title page for cards as they enter the viewport. Local details are
 * read from the on-device index; online titles use the shared TMDB cache. The
 * work is queued and deduplicated so a whole grid mounting at once does not
 * run every read on the same frame.
 */
export function prefetchTitleCards(items: ItemCard[], api: LocalCatalog, signal?: AbortSignal) {
  const localIds: string[] = [];
  const remote: { mediaType: "movie" | "tv"; tmdbId: number }[] = [];
  const urls: (string | null | undefined)[] = [];
  for (const item of items) {
    if (!item || item.kind === "episode") continue;
    urls.push(item.poster, item.backdrop);
    const remoteId = parseRemotePublicId(item.publicId);
    if (remoteId) remote.push(remoteId);
    else if (item.source !== "server") localIds.push(item.publicId);
  }
  prefetchImages(urls, 16, signal);
  if (localIds.length) prefetchLocalDetails(api, localIds, signal);
  if (remote.length) prefetchDetails(remote, 4, true, signal);
}

/**
 * Touch-down on a card: start loading its title page ahead of the press
 * completing, outside the background queues. The page joins these requests.
 */
export function prefetchTitleIntent(item: ItemCard, api: LocalCatalog) {
  if (item.kind === "episode") return;
  rememberTitlePreview(item);
  const remoteId = parseRemotePublicId(item.publicId);
  if (remoteId) void fetchDetail(remoteId.mediaType, remoteId.tmdbId).catch(() => {});
  else prefetchLocalDetailNow(api, item.publicId);
}

/** `prefetchTitleIntent` bound to the active catalog, for `onPressIn`. */
export function useTitleIntent() {
  const { api } = useClient();
  return useEventCallback((item: ItemCard) => prefetchTitleIntent(item, api));
}

type ViewToken = { item?: ItemCard | null };

const VIEWABILITY = {
  itemVisiblePercentThreshold: 30,
  minimumViewTime: 120,
};

/**
 * A stable `onViewableItemsChanged`/`viewabilityConfig` pair for FlatLists.
 * FlatList requires both to keep their identity for the life of the list.
 */
export function useTitlePrefetch() {
  const { api } = useClient();
  const viewport = useRef<AbortController | null>(null);
  useEffect(() => () => viewport.current?.abort(), [api]);
  const onViewableItemsChanged = useEventCallback(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const items: ItemCard[] = [];
      for (const token of viewableItems) {
        if (token.item) items.push(token.item);
      }
      viewport.current?.abort();
      viewport.current = new AbortController();
      if (items.length) prefetchTitleCards(items, api, viewport.current.signal);
    },
  );
  return {
    onViewableItemsChanged,
    viewabilityConfig: VIEWABILITY,
  };
}
