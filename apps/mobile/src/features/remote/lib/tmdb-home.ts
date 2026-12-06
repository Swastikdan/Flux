/**
 * Home shelves for the online catalog: the row definitions (plain TMDB lists,
 * or Discover queries in family mode), the full Home fetch, "See all" paging
 * and the persisted Home snapshot.
 */

import { familyCertificateList } from "@/core/content/audience";
import { readRemoteCache, writeRemoteCache } from "@/features/remote/lib/remote-cache";
import { checkCancelled, get, isListable, listMediaType, toTitle, type TmdbMedia } from "@/features/remote/lib/tmdb-client";
import {
  CatalogError,
  remoteCatalogOptions,
  remoteOptionsKey,
  type RemoteCatalogOptions,
  type RemoteHome,
  type RemoteTitle,
} from "@/features/remote/lib/tmdb-types";

let homeCache: { key: string; value: RemoteHome } | null = null;

export function peekHome(key = "latest") {
  return homeCache?.key === key ? homeCache.value : null;
}

/** Forget the in-memory Home snapshot. */
export function clearHomeCache() {
  homeCache = null;
}

export const HOME_ROWS = [
  {
    key: "trending-day",
    title: "Trending today",
    paths: ["/trending/all/day"],
  },
  {
    key: "popular",
    title: "Popular",
    paths: ["/movie/popular", "/tv/popular"],
  },
  {
    key: "top-rated",
    title: "Top rated",
    paths: ["/movie/top_rated", "/tv/top_rated"],
  },
  {
    key: "airing-now",
    title: "Airing now",
    paths: ["/tv/on_the_air"],
  },
] as const;

function isoDay(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * TMDB's list endpoints have no maturity filter. In family mode the shelves
 * switch to Discover, where every result is restricted to the selected rating
 * system before it reaches the device.
 */
function familyHomeRows(options: RemoteCatalogOptions) {
  const value = remoteCatalogOptions(options);
  const maxAge = value.maxAge ?? 14;
  const movie = familyCertificateList(value.region, maxAge, false);
  // TMDB has TV content ratings for only a few regions. Everywhere else the
  // US TV labels are the only useful filter; Indian TV uses the Indian bands.
  const tvRegion = value.region === "IN" ? "IN" : "US";
  const tv = familyCertificateList(tvRegion, maxAge, true);
  const common = (country: string, certificates: string) =>
    new URLSearchParams({
      include_adult: "false",
      certification_country: country,
      certification: certificates,
    }).toString();
  const movieBase = common(value.region, movie);
  const tvBase = common(tvRegion, tv);
  const today = isoDay();
  const discover = (path: string, params: string, extra = "") =>
    `${path}?${params}${extra}`;
  return [
    {
      key: "popular",
      title: "Popular",
      paths: [
        discover("/discover/movie", movieBase, `&sort_by=popularity.desc&release_date.lte=${today}`),
        discover("/discover/tv", tvBase, `&sort_by=popularity.desc&first_air_date.lte=${today}`),
      ],
    },
    {
      key: "family-picks",
      title: "Family picks",
      paths: [
        discover("/discover/movie", movieBase, `&sort_by=popularity.desc&with_genres=10751&release_date.lte=${today}`),
        discover("/discover/tv", tvBase, `&sort_by=popularity.desc&with_genres=10751&first_air_date.lte=${today}`),
      ],
    },
    {
      key: "top-rated",
      title: "Top rated",
      paths: [
        discover("/discover/movie", movieBase, `&sort_by=vote_average.desc&vote_count.gte=300&release_date.lte=${today}`),
        discover("/discover/tv", tvBase, `&sort_by=vote_average.desc&vote_count.gte=100&first_air_date.lte=${today}`),
      ],
    },
  ];
}

/** Mix two TMDB lists so one shelf shows movies and series evenly. */
function interleave<T>(lists: T[][]): T[] {
  const merged: T[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) {
      const item = list[index];
      if (item != null) merged.push(item);
    }
  }
  return merged;
}

/** Map one TMDB list response to listable titles. */
function listTitles(body: { results?: TmdbMedia[] }, path: string) {
  return (body.results ?? [])
    .filter(isListable)
    .map((media) => toTitle(media, listMediaType(path)));
}

export async function fetchHome(
  signal?: AbortSignal,
  options: RemoteCatalogOptions = {},
  publish?: (value: RemoteHome) => void,
): Promise<RemoteHome> {
  checkCancelled(signal);
  const value = remoteCatalogOptions(options);
  const key = remoteOptionsKey(value);
  const rowsDefinition =
    value.maxAge != null ? familyHomeRows(value) : HOME_ROWS;
  const replies = new Map<string, { items: RemoteTitle[]; failed: boolean }>();
  let fallback = peekHome(key);
  let finished = false;
  let failures = 0;
  let successes = 0;
  let lastError: unknown = null;

  function snapshot(): RemoteHome {
    const rows = rowsDefinition.flatMap(({ key: rowKey, title }) => {
      const reply = replies.get(rowKey);
      const saved = fallback?.rows.find((row) => row.key === rowKey);
      const items = reply?.failed && saved ? saved.items : reply?.items ?? saved?.items ?? [];
      return items.length ? [{ key: rowKey, title, items }] : [];
    });
    const featured = rows
      .flatMap((row) => row.items)
      .find((item) => item.backdrop) ?? null;
    return { featured, rows };
  }

  function save(home: RemoteHome) {
    homeCache = { key, value: home };
    void writeRemoteCache("home", key, home);
  }

  if (!fallback) {
    void loadCachedHome(value).then((cached) => {
      if (!cached || signal?.aborted || (finished && !failures)) return;
      fallback = cached;
      if (!peekHome(key)) homeCache = { key, value: cached };
      const home = snapshot();
      if (home.rows.length) {
        publish?.(home);
        if (finished && successes) save(home);
      }
    });
  }

  await Promise.all(
    rowsDefinition.map(async (row) => {
      let failed = false;
      const lists = await Promise.all(
        row.paths.map(async (path) => {
          try {
            const items = listTitles(await get<{ results?: TmdbMedia[] }>(path, signal, 1), path);
            successes += 1;
            return items;
          } catch (error) {
            if (signal?.aborted) throw error;
            failed = true;
            failures += 1;
            lastError = error;
            return [] as RemoteTitle[];
          }
        }),
      );
      checkCancelled(signal);
      replies.set(row.key, { items: interleave(lists), failed });
      const home = snapshot();
      if (home.rows.length) publish?.(home);
    }),
  );
  checkCancelled(signal);
  finished = true;
  const home = snapshot();
  if (!home.rows.length && failures) {
    throw lastError instanceof Error
      ? lastError
      : new CatalogError("Could not load online titles.");
  }
  // When disk is still loading, a partial Home must not replace the saved rows.
  if (!failures || (fallback && successes && home.rows.length)) save(home);
  return home;
}

/** The shelf definition behind a Home row, for the same family options. */
export function homeRowDefinition(
  key: string,
  options: RemoteCatalogOptions = {},
) {
  const value = remoteCatalogOptions(options);
  const rows = value.maxAge != null ? familyHomeRows(value) : HOME_ROWS;
  return (rows as readonly { key: string; title: string; paths: readonly string[] }[])
    .find((row) => row.key === key) ?? null;
}

/**
 * One page of a Home shelf for the "See all" list. Each path of the shelf is
 * paged together, so a mixed shelf keeps movies and series interleaved.
 */
export async function fetchHomeRowPage(
  key: string,
  page: number,
  options: RemoteCatalogOptions = {},
  signal?: AbortSignal,
): Promise<{ title: string; items: RemoteTitle[]; hasMore: boolean }> {
  const row = homeRowDefinition(key, options);
  if (!row) throw new CatalogError("This list is not available.");
  let hasMore = false;
  const lists = await Promise.all(
    row.paths.map(async (path) => {
      const body = await get<{ results?: TmdbMedia[]; total_pages?: number }>(
        `${path}${path.includes("?") ? "&" : "?"}page=${page}`,
        signal,
      );
      // TMDB serves at most 500 pages per list.
      if (page < Math.min(500, body.total_pages ?? 1)) hasMore = true;
      return listTitles(body, path);
    }),
  );
  return { title: row.title, items: interleave(lists), hasMore };
}

/**
 * The last home response saved on this device. Home paints from this before
 * its network refresh finishes; the refresh then replaces the stored rows.
 */
export async function loadCachedHome(
  options: RemoteCatalogOptions = {},
): Promise<RemoteHome | null> {
  const key = remoteOptionsKey(options);
  if (homeCache?.key === key) return homeCache.value;
  const cached = await readRemoteCache<RemoteHome>("home", key);
  if (!cached) return null;
  return peekHome(key) ?? cached.value;
}
