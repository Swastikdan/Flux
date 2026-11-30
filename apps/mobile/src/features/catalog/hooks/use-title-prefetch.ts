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
export function prefetchTitleCards(items: ItemCard[], api: LocalCatalog) {
  const localIds: string[] = [];
  const remote: { mediaType: "movie" | "tv"; tmdbId: number }[] = [];
  for (const item of items) {
    if (!item || item.kind === "episode") continue;
    prefetchImages([item.poster, item.backdrop], 2);
    const remoteId = parseRemotePublicId(item.publicId);
    if (remoteId) remote.push(remoteId);
    else localIds.push(item.publicId);
  }
  if (localIds.length) prefetchLocalDetails(api, localIds);
  if (remote.length) prefetchDetails(remote, 4, true);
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
  const onViewableItemsChanged = useEventCallback(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const items: ItemCard[] = [];
      for (const token of viewableItems) {
        if (token.item) items.push(token.item);
      }
      if (items.length) prefetchTitleCards(items, api);
    },
  );
  return {
    onViewableItemsChanged,
    viewabilityConfig: VIEWABILITY,
  };
}
