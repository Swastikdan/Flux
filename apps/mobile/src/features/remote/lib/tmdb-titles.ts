/**
 * Title-level TMDB reads: detail, season episodes, recommendations,
 * collections, search and the episode calendar.
 *
 * Each read resolves from memory, then SQLite (`remote-cache`), then the
 * network. A cached hit schedules a quiet background refresh once it is older
 * than `BACKGROUND_REFRESH_MS`; the current screen keeps its snapshot.
 */

import { isReleased } from "@/core/content/release";
import { readRemoteCache, writeRemoteCache } from "@/features/remote/lib/remote-cache";
import { checkCancelled, get, posterUrl, toTitle, type TmdbMedia } from "@/features/remote/lib/tmdb-client";
import { mapDetail, type TmdbDetail } from "@/features/remote/lib/tmdb-detail";
import {
  CatalogError,
  certificationFor,
  remoteAllowed,
  remoteCatalogOptions,
  type RemoteCatalogOptions,
  type RemoteCollection,
  type RemoteDetail,
  type RemoteEpisode,
  type RemoteMediaType,
  type RemoteTitle,
} from "@/features/remote/lib/tmdb-types";

/** Revalidate a cached title/season only when it is this old. */
const BACKGROUND_REFRESH_MS = 10 * 60_000;
const DETAIL_LIMIT = 48;
const SEASON_LIMIT = 32;

const detailCache = new Map<string, RemoteDetail>();
const seasonCache = new Map<string, RemoteEpisode[]>();
const recommendationCache = new Map<string, RemoteTitle[]>();
const collectionCache = new Map<string, RemoteCollection>();
type SharedRequest<T> = {
  promise: Promise<T>;
  controller: AbortController;
  subscribers: number;
};
const detailRequests = new Map<string, SharedRequest<RemoteDetail>>();
const seasonRequests = new Map<string, SharedRequest<RemoteEpisode[]>>();
const detailStamps = new Map<string, number>();
const seasonStamps = new Map<string, number>();
const recommendationStamps = new Map<string, number>();
const collectionStamps = new Map<string, number>();
const detailRefreshes = new Set<string>();
const seasonRefreshes = new Set<string>();
const recommendationRefreshes = new Set<string>();
const collectionRefreshes = new Set<string>();

/** A prefetched detail already mapped to the UI shape, for a synchronous first frame. */
export function peekDetail(mediaType: RemoteMediaType, tmdbId: number) {
  return detailCache.get(`${mediaType}:${tmdbId}`) ?? null;
}

export function peekSeason(tmdbId: number, season: number) {
  return seasonCache.get(`${tmdbId}:${season}`) ?? null;
}

export function peekCollection(collectionId: number) {
  return collectionCache.get(String(collectionId)) ?? null;
}

/** Forget every in-memory title, season, recommendation and collection. */
export function clearTitleCaches() {
  for (const map of [
    detailCache,
    seasonCache,
    recommendationCache,
    collectionCache,
    detailStamps,
    seasonStamps,
    recommendationStamps,
    collectionStamps,
  ])
    map.clear();
  for (const set of [
    detailRefreshes,
    seasonRefreshes,
    recommendationRefreshes,
    collectionRefreshes,
  ])
    set.clear();
}

/** Insert as most-recent and evict the oldest entry past `limit`. */
function remember<V>(
  map: Map<string, V>, stamps: Map<string, number>, key: string, value: V,
  limit: number, updatedAt = Date.now(),
) {
  map.delete(key);
  map.set(key, value);
  stamps.set(key, updatedAt);
  if (map.size > limit) {
    const oldest = map.keys().next().value!;
    map.delete(oldest);
    stamps.delete(oldest);
  }
}

/** Run `request` in the background when `key` is stale and not already refreshing. */
function refreshQuietly(
  refreshes: Set<string>,
  stamps: Map<string, number>,
  key: string,
  request: () => Promise<unknown>,
) {
  const stamp = stamps.get(key);
  const stale = stamp == null || Date.now() - stamp >= BACKGROUND_REFRESH_MS;
  if (refreshes.has(key) || !stale) return;
  refreshes.add(key);
  void request()
    .catch(() => {})
    .finally(() => refreshes.delete(key));
}

/** Share one in-flight `load` per key between concurrent callers. */
function sharedRequest<T>(
  requests: Map<string, SharedRequest<T>>,
  key: string,
  signal: AbortSignal | undefined,
  load: (signal: AbortSignal) => Promise<T>,
) {
  checkCancelled(signal);
  let active = requests.get(key);
  if (!active) {
    const controller = new AbortController();
    const request: SharedRequest<T> = {
      controller,
      subscribers: 0,
      promise: load(controller.signal).finally(() => {
        if (requests.get(key) === request) requests.delete(key);
      }),
    };
    requests.set(key, request);
    active = request;
  }

  const request = active;
  request.subscribers += 1;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      request.subscribers -= 1;
      if (!request.subscribers && requests.get(key) === request) {
        requests.delete(key);
        request.controller.abort();
      }
      reject(new CatalogError("Cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    void request.promise.then(resolve, reject).finally(() => {
      signal?.removeEventListener("abort", onAbort);
    });
  });
}

// --- detail ------------------------------------------------------------------

async function requestDetail(
  mediaType: RemoteMediaType,
  tmdbId: number,
  signal?: AbortSignal,
): Promise<RemoteDetail> {
  const requestKey = `${mediaType}:${tmdbId}`;
  const ratings =
    mediaType === "tv" ? "content_ratings" : "release_dates";
  const body = await get<TmdbDetail>(
    `/${mediaType}/${tmdbId}?append_to_response=external_ids,credits,videos,images,${ratings}&include_image_language=en,null`,
    signal,
  );
  const detail = mapDetail(body, mediaType);
  remember(detailCache, detailStamps, requestKey, detail, DETAIL_LIMIT);
  void writeRemoteCache("detail", requestKey, detail);
  return detail;
}

function scheduleDetailRefresh(mediaType: RemoteMediaType, tmdbId: number) {
  refreshQuietly(detailRefreshes, detailStamps, `${mediaType}:${tmdbId}`, () =>
    requestDetail(mediaType, tmdbId),
  );
}

export async function fetchDetail(
  mediaType: RemoteMediaType,
  tmdbId: number,
  signal?: AbortSignal,
): Promise<RemoteDetail> {
  checkCancelled(signal);
  const requestKey = `${mediaType}:${tmdbId}`;
  // Already resolved in this session. The next screen render is instant.
  const memo = detailCache.get(requestKey);
  if (memo) {
    scheduleDetailRefresh(mediaType, tmdbId);
    return memo;
  }
  // A card prefetch can overlap the tap that opens its page. Share the request
  // so the page waits on one round trip instead of starting a second one.
  return sharedRequest(detailRequests, requestKey, signal, async (sharedSignal) => {
    const stored = await readRemoteCache<RemoteDetail>("detail", requestKey);
    checkCancelled(sharedSignal);
    if (
      stored &&
      "releaseDate" in stored.value &&
      typeof stored.value.certifications === "object"
    ) {
      remember(detailCache, detailStamps, requestKey, stored.value, DETAIL_LIMIT, stored.updatedAt);
      // Show the saved title now, then refresh it for the next open.
      scheduleDetailRefresh(mediaType, tmdbId);
      return stored.value;
    }
    // An entry written before ratings/release dates existed is replaced now:
    // never paint an old, unrated title into Kids mode.
    return requestDetail(mediaType, tmdbId, sharedSignal);
  });
}

/**
 * Search and recommendation endpoints omit age ratings. In family mode only,
 * resolve each candidate's detail (already cached/prefetched) and keep the
 * titles that pass the policy. Failures are treated as unrated.
 */
async function certifyTitles(
  titles: RemoteTitle[],
  options: RemoteCatalogOptions,
  signal?: AbortSignal,
): Promise<RemoteTitle[]> {
  const value = remoteCatalogOptions(options);
  const candidates = titles.filter((title) =>
    isReleased(title.releaseDate),
  );
  const accepted = new Map<string, RemoteTitle>();
  const queue = [...candidates];
  const worker = async () => {
    for (;;) {
      const title = queue.shift();
      if (!title) return;
      if (signal?.aborted) throw new CatalogError("Cancelled.");
      try {
        const detail = await fetchDetail(title.mediaType, title.tmdbId, signal);
        if (!remoteAllowed(detail, value)) continue;
        accepted.set(`${title.mediaType}:${title.tmdbId}`, {
          ...title,
          releaseDate: detail.releaseDate ?? title.releaseDate,
          certification: certificationFor(detail, value.region),
        });
      } catch {
        if (!value.blockUnrated)
          accepted.set(`${title.mediaType}:${title.tmdbId}`, title);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(5, queue.length) }, () => worker()),
  );
  return candidates
    .map((title) => accepted.get(`${title.mediaType}:${title.tmdbId}`))
    .filter((title): title is RemoteTitle => Boolean(title));
}

/** Released titles only, or the family-certified subset in family mode. */
function allowedTitles(
  titles: RemoteTitle[],
  value: ReturnType<typeof remoteCatalogOptions>,
  signal?: AbortSignal,
) {
  return value.maxAge == null
    ? titles.filter((title) => isReleased(title.releaseDate))
    : certifyTitles(titles, value, signal);
}

export async function searchTitles(
  query: string,
  signal?: AbortSignal,
  options: RemoteCatalogOptions = {},
): Promise<RemoteTitle[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const value = remoteCatalogOptions(options);
  const body = await get<{ results?: TmdbMedia[] }>(
    `/search/multi?query=${encodeURIComponent(trimmed)}&include_adult=false`,
    signal,
  );
  const titles = (body.results ?? [])
    .filter(
      (media) =>
        (media.media_type === "movie" || media.media_type === "tv") &&
        media.adult !== true &&
        isReleased(media.release_date ?? media.first_air_date),
    )
    .map((media) => toTitle(media, media.media_type === "tv" ? "tv" : "movie"));
  return value.maxAge == null
    ? titles
    : certifyTitles(titles, value, signal);
}

// --- seasons -----------------------------------------------------------------

async function requestSeason(
  tmdbId: number,
  season: number,
  signal?: AbortSignal,
): Promise<RemoteEpisode[]> {
  const requestKey = `${tmdbId}:${season}`;
  const body = await get<{
    episodes?: {
      episode_number: number;
      season_number: number;
      name?: string;
      overview?: string;
      still_path?: string | null;
      runtime?: number | null;
      air_date?: string | null;
    }[];
  }>(`/tv/${tmdbId}/season/${season}`, signal);
  const episodes = (body.episodes ?? []).map((episode) => ({
    number: episode.episode_number,
    season: episode.season_number,
    title: episode.name ?? `Episode ${episode.episode_number}`,
    overview: episode.overview ?? "",
    still: posterUrl(episode.still_path, "w300"),
    runtime: episode.runtime ?? null,
    airDate: episode.air_date ?? null,
  }));
  remember(seasonCache, seasonStamps, requestKey, episodes, SEASON_LIMIT);
  void writeRemoteCache("season", requestKey, episodes);
  return episodes;
}

function scheduleSeasonRefresh(tmdbId: number, season: number) {
  refreshQuietly(seasonRefreshes, seasonStamps, `${tmdbId}:${season}`, () =>
    requestSeason(tmdbId, season),
  );
}

export async function fetchSeason(
  tmdbId: number,
  season: number,
  signal?: AbortSignal,
): Promise<RemoteEpisode[]> {
  checkCancelled(signal);
  const requestKey = `${tmdbId}:${season}`;
  const memo = seasonCache.get(requestKey);
  if (memo) {
    scheduleSeasonRefresh(tmdbId, season);
    return memo;
  }
  // The title header and the season page both ask for the same season in the
  // same commit. Share that request instead of spending two network round trips.
  return sharedRequest(seasonRequests, requestKey, signal, async (sharedSignal) => {
    const stored = await readRemoteCache<RemoteEpisode[]>("season", requestKey);
    checkCancelled(sharedSignal);
    if (stored) {
      remember(seasonCache, seasonStamps, requestKey, stored.value, SEASON_LIMIT, stored.updatedAt);
      scheduleSeasonRefresh(tmdbId, season);
      return stored.value;
    }
    return requestSeason(tmdbId, season, sharedSignal);
  });
}

// --- recommendations ---------------------------------------------------------

async function requestRecommendations(
  mediaType: RemoteMediaType,
  tmdbId: number,
  signal?: AbortSignal,
): Promise<RemoteTitle[]> {
  const requestKey = `${mediaType}:${tmdbId}`;
  const body = await get<{ results?: TmdbMedia[] }>(
    `/${mediaType}/${tmdbId}/recommendations`,
    signal,
  );
  const seen = new Set<number>();
  const titles: RemoteTitle[] = [];
  for (const media of body.results ?? []) {
    if (media.media_type === "person" || media.adult === true) continue;
    const title = toTitle(media, mediaType);
    if (seen.has(title.tmdbId)) continue;
    seen.add(title.tmdbId);
    titles.push(title);
  }
  remember(recommendationCache, recommendationStamps, requestKey, titles, DETAIL_LIMIT);
  void writeRemoteCache("recommendations", requestKey, titles);
  return titles;
}

function scheduleRecommendationRefresh(
  mediaType: RemoteMediaType,
  tmdbId: number,
) {
  refreshQuietly(
    recommendationRefreshes,
    recommendationStamps,
    `${mediaType}:${tmdbId}`,
    () => requestRecommendations(mediaType, tmdbId),
  );
}

export async function fetchRecommendations(
  mediaType: RemoteMediaType,
  tmdbId: number,
  signal?: AbortSignal,
  options: RemoteCatalogOptions = {},
): Promise<RemoteTitle[]> {
  const requestKey = `${mediaType}:${tmdbId}`;
  const value = remoteCatalogOptions(options);
  const memo = recommendationCache.get(requestKey);
  if (memo) {
    scheduleRecommendationRefresh(mediaType, tmdbId);
    return allowedTitles(memo, value, signal);
  }
  const stored = await readRemoteCache<RemoteTitle[]>(
    "recommendations",
    requestKey,
  );
  if (stored) {
    remember(recommendationCache, recommendationStamps, requestKey, stored.value, DETAIL_LIMIT, stored.updatedAt);
    scheduleRecommendationRefresh(mediaType, tmdbId);
    return allowedTitles(stored.value, value, signal);
  }
  const fresh = await requestRecommendations(mediaType, tmdbId, signal);
  return allowedTitles(fresh, value, signal);
}

// --- collections -------------------------------------------------------------

interface TmdbCollection {
  id: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  parts?: TmdbMedia[];
}

async function requestCollection(
  collectionId: number,
  signal?: AbortSignal,
): Promise<RemoteCollection> {
  const requestKey = String(collectionId);
  const body = await get<TmdbCollection>(
    `/collection/${collectionId}?language=en-US`,
    signal,
  );
  const seen = new Set<number>();
  const parts: RemoteTitle[] = [];
  for (const media of body.parts ?? []) {
    if (!media.id || media.adult === true || seen.has(media.id)) continue;
    seen.add(media.id);
    parts.push(toTitle(media, "movie"));
  }
  const collection: RemoteCollection = {
    id: body.id,
    name: body.name?.trim() || "Collection",
    overview: body.overview ?? "",
    poster: posterUrl(body.poster_path, "w500"),
    backdrop: posterUrl(body.backdrop_path, "w1280"),
    parts,
  };
  remember(collectionCache, collectionStamps, requestKey, collection, DETAIL_LIMIT);
  void writeRemoteCache("collection", requestKey, collection);
  return collection;
}

function scheduleCollectionRefresh(collectionId: number) {
  refreshQuietly(collectionRefreshes, collectionStamps, String(collectionId), () =>
    requestCollection(collectionId),
  );
}

/** Every movie in a TMDB collection, cached so the list opens offline. */
export async function fetchCollection(
  collectionId: number,
  signal?: AbortSignal,
  options: RemoteCatalogOptions = {},
): Promise<RemoteCollection> {
  const requestKey = String(collectionId);
  const value = remoteCatalogOptions(options);
  const filtered = async (collection: RemoteCollection) => ({
    ...collection,
    parts: await allowedTitles(collection.parts, value, signal),
  });
  const memo = collectionCache.get(requestKey);
  if (memo) {
    scheduleCollectionRefresh(collectionId);
    return filtered(memo);
  }
  const stored = await readRemoteCache<RemoteCollection>(
    "collection",
    requestKey,
  );
  if (stored) {
    remember(collectionCache, collectionStamps, requestKey, stored.value, DETAIL_LIMIT, stored.updatedAt);
    scheduleCollectionRefresh(collectionId);
    return filtered(stored.value);
  }
  return filtered(await requestCollection(collectionId, signal));
}

// --- calendar ----------------------------------------------------------------

/** Known episodes of a series airing between `from` and `to` (ISO dates, inclusive). */
export async function fetchEpisodeCalendar(
  tmdbId: number,
  from: string,
  to: string,
  signal?: AbortSignal,
) {
  type Airing = { season_number: number; episode_number: number; air_date: string | null; name: string };
  const show = await get<{
    last_episode_to_air?: Airing | null;
    next_episode_to_air?: Airing | null;
  }>(`/tv/${tmdbId}`, signal);
  const airings = [show.last_episode_to_air, show.next_episode_to_air].filter(
    (episode) => episode != null,
  );
  const seasons = [...new Set(airings.map((episode) => episode.season_number))];
  const known = new Map(airings.map((episode) => [
    `${episode.season_number}:${episode.episode_number}`,
    { season: episode.season_number, number: episode.episode_number, title: episode.name, airDate: episode.air_date },
  ]));
  await Promise.all(seasons.map(async (season) => {
    const episodes = await fetchSeason(tmdbId, season, signal).catch(() => []);
    for (const episode of episodes) known.set(`${season}:${episode.number}`, episode);
  }));
  return [...known.values()].filter((episode) => episode.airDate && episode.airDate >= from && episode.airDate <= to);
}
