/// Query option factories for TanStack Query.
///
/// Centralising stale times here keeps screens snappy: catalog data is
/// effectively static while browsing, watch state and scan progress are the
/// only live pieces.
import { queryOptions, keepPreviousData } from "@tanstack/react-query";
import type { ItemCard } from "@flux/api-client";
import { api } from "@/client";
import {
  cacheKeys,
  cachePersonArtwork,
  cacheTitleArtwork,
  filterCachedItems,
  readCached,
  searchCachedItems,
  writeCached,
} from "@/lib/library-cache";

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Network first, cache second: a failed read still renders the last catalog. */
async function cachedQuery<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  if (isOffline()) {
    const cached = await readCached<T>(key);
    if (cached != null) return cached;
    return fetch();
  }
  try {
    const value = await fetch();
    await writeCached(key, value);
    return value;
  } catch (error) {
    const cached = await readCached<T>(key);
    if (cached != null) return cached;
    throw error;
  }
}

interface CachedCatalog {
  items: ItemCard[];
}

async function offlineCatalog(): Promise<CachedCatalog | null> {
  return await readCached<CachedCatalog>(cacheKeys.allItems);
}

export const queries = {
  serverStatus: () =>
    queryOptions({
      queryKey: ["server-status"],
      queryFn: api.serverStatus,
      refetchInterval: (q) => {
        // Poll fast only while a scan or preparation job is running. The idle
        // cadence is deliberately slow: the response advances uptimeSeconds on
        // every poll, so a fast idle loop is enough to re-render every
        // subscribed screen even when a quiet server has nothing new to show.
        const data = q.state.data;
        if (data?.scan?.status === "running") return 1500;
        if (data?.optimizer?.running || (data?.optimizer?.queued ?? 0) > 0) return 2500;
        return 20_000;
      },
    }),

  playbackDiagnostics: () =>
    queryOptions({
      queryKey: ["playback-diagnostics"],
      queryFn: api.playbackDiagnostics,
      refetchInterval: 15_000,
    }),

  home: () =>
    queryOptions({
      queryKey: ["home"],
      queryFn: () => cachedQuery(cacheKeys.home, api.home),
      staleTime: 60_000,
    }),

  history: (limit = 120, offset = 0) =>
    queryOptions({
      queryKey: ["history", limit, offset],
      queryFn: () => api.history(limit, offset),
      staleTime: 30_000,
    }),

  items: (query: {
    kind?: "movie" | "series";
    libraryId?: number;
    sort?: string;
    unwatched?: boolean;
    genre?: string;
    yearFrom?: number;
    yearTo?: number;
    minRating?: number;
    maxRuntime?: number;
    watchlist?: boolean;
    favorite?: boolean;
    hidden?: boolean;
    minUserRating?: number;
    limit?: number;
    offset?: number;
  }) =>
    queryOptions({
      queryKey: ["items", query],
      queryFn: async () => {
        const limit = query.limit ?? 200;
        const offset = query.offset ?? 0;
        if (!isOffline()) {
          try {
            return await api.items({ ...query, limit, offset });
          } catch (error) {
            const catalog = await offlineCatalog();
            if (catalog) {
              const items = filterCachedItems(catalog.items, query);
              return { items, total: items.length };
            }
            throw error;
          }
        }
        const catalog = await offlineCatalog();
        if (catalog) {
          const items = filterCachedItems(catalog.items, query);
          return { items, total: items.length };
        }
        return api.items({ ...query, limit, offset });
      },
      staleTime: 60_000,
      placeholderData: keepPreviousData,
    }),

  similar: (itemId: number) =>
    queryOptions({
      queryKey: ["similar", itemId],
      queryFn: () => api.similar(itemId),
      staleTime: 120_000,
    }),

  collections: (itemId?: number) =>
    queryOptions({
      queryKey: ["collections", itemId ?? 0],
      queryFn: () => api.collections(itemId),
      staleTime: 30_000,
    }),

  collection: (id: number) =>
    queryOptions({
      queryKey: ["collection", id],
      queryFn: () => api.collection(id),
      staleTime: 30_000,
    }),

  title: (id: number | string) =>
    queryOptions({
      queryKey: ["title", id],
      queryFn: async () => {
        const detail = await cachedQuery(cacheKeys.title(id), () => api.title(id));
        cacheTitleArtwork(detail);
        return detail;
      },
      staleTime: 60_000,
    }),

  person: (id: number) =>
    queryOptions({
      queryKey: ["person", id],
      queryFn: async () => {
        const detail = await cachedQuery(cacheKeys.person(id), () => api.person(id));
        cachePersonArtwork(detail);
        return detail;
      },
      staleTime: 60_000,
    }),

  search: (q: string) =>
    queryOptions({
      queryKey: ["search", q],
      queryFn: async () => {
        if (!isOffline()) {
          try {
            return await api.search(q);
          } catch (error) {
            const catalog = await offlineCatalog();
            if (catalog) return searchCachedItems(catalog.items, q);
            throw error;
          }
        }
        const catalog = await offlineCatalog();
        if (catalog) return searchCachedItems(catalog.items, q);
        return api.search(q);
      },
      enabled: q.trim().length > 0,
      placeholderData: keepPreviousData,
    }),

  subtitles: (fileId: number) =>
    queryOptions({
      queryKey: ["subtitles", fileId],
      queryFn: () => api.subtitles(fileId),
      staleTime: Infinity,
    }),

  play: (fileId: number, caps?: string, audioIndex = -1, quality = "original") =>
    queryOptions({
      queryKey: ["play", fileId, caps ?? "", audioIndex, quality],
      queryFn: () => api.play(fileId, caps ? JSON.parse(caps) : undefined, audioIndex, quality),
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      // Trickplay extraction runs in the background after the first play.
      // Poll until it finishes so the scrub preview appears without a reload.
      refetchInterval: (q) => {
        const status = q.state.data?.trickplay?.status;
        return status === "queued" || status === "running" ? 3000 : false;
      },
    }),


  optimizer: () =>
    queryOptions({
      queryKey: ["optimizer"],
      queryFn: api.optimizeStatus,
      refetchInterval: (q) =>
        q.state.data?.running || q.state.data?.queued ? 2000 : 30_000,
    }),

  sessions: () =>
    queryOptions({
      queryKey: ["sessions"],
      queryFn: api.sessions,
      refetchInterval: 5_000,
    }),

  devices: () =>
    queryOptions({
      queryKey: ["devices"],
      queryFn: api.devices,
      staleTime: 10_000,
    }),

  trickplay: () =>
    queryOptions({
      queryKey: ["trickplay-status"],
      queryFn: api.trickplayStatus,
      refetchInterval: (q) =>
        q.state.data?.running || q.state.data?.queued ? 2000 : 30_000,
    }),

  // --- admin ---

  libraries: () =>
    queryOptions({
      queryKey: ["libraries"],
      queryFn: () => api.libraries().then((r) => r.libraries),
      refetchInterval: 15_000,
    }),

  settings: () =>
    queryOptions({ queryKey: ["settings"], queryFn: api.settings }),

  review: (params?: {
    status?: "attention" | "all" | "matched" | "review" | "unmatched";
    q?: string;
  }) =>
    queryOptions({
      queryKey: ["review", params?.status ?? "attention", params?.q ?? ""],
      queryFn: () => api.review(params),
      refetchInterval: 20_000,
      placeholderData: keepPreviousData,
    }),

  logs: (filter?: { level?: string; component?: string; search?: string }) =>
    queryOptions({
      queryKey: ["logs", filter?.level ?? "", filter?.component ?? "", filter?.search ?? ""],
      queryFn: () => api.logs(filter).then((r) => r.lines),
      refetchInterval: 10_000,
      placeholderData: keepPreviousData,
    }),

  crashes: () =>
    queryOptions({
      queryKey: ["crashes"],
      queryFn: () => api.crashes().then((r) => r.crashes),
    }),
};
