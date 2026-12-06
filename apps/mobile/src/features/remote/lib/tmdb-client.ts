/**
 * Low-level TMDB access: token resolution, the retrying `get` with a short
 * in-memory response cache, and mapping of TMDB list items to `RemoteTitle`.
 */

import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { isReleased } from "@/core/content/release";
import {
  CatalogError,
  type RemoteMediaType,
  type RemoteTitle,
} from "@/features/remote/lib/tmdb-types";

const BASE = "https://api.themoviedb.org/3";
const IMAGE = "https://image.tmdb.org/t/p";
const TOKEN_KEY = "flux.local.tmdb-token";
const CACHE_MS = 10 * 60_000;

let resolvedToken: string | null = null;
let tokenRead: Promise<string | null> | undefined;

async function token(): Promise<string> {
  if (resolvedToken) return resolvedToken;
  const bundled =
    (Constants.expoConfig?.extra?.tmdbToken as string | undefined) ||
    process.env.EXPO_PUBLIC_TMDB_TOKEN ||
    process.env.EXPO_PUBLIC_TMDB_ACCESS_TOKEN;
  const value = bundled || await (tokenRead ??= SecureStore.getItemAsync(TOKEN_KEY)
    .catch(() => null)
    .finally(() => { tokenRead = undefined; }));
  if (!value) throw new CatalogError("This build has no TMDB configuration.");
  resolvedToken = value;
  return value;
}

const cache = new Map<string, { at: number; value: unknown }>();

export function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new CatalogError("Cancelled.");
}

function waitForToken(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new CatalogError("TMDB did not respond in time."));
    signal.addEventListener("abort", abort, { once: true });
    void token().then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function waitRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

/** GET a TMDB path with a 12s timeout, 5xx/network retries and a 10 min cache. */
export async function get<T>(path: string, signal?: AbortSignal, attempts = 2): Promise<T> {
  checkCancelled(signal);
  const cached = cache.get(path);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value as T;

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    if (attempt > 0) await waitRetry(300 * 2 ** (attempt - 1), signal);
    checkCancelled(signal);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const forward = () => controller.abort();
    signal?.addEventListener("abort", forward, { once: true });
    try {
      const response = await fetch(`${BASE}${path}`, {
        signal: controller.signal,
        headers: {
          accept: "application/json",
          authorization: `Bearer ${await waitForToken(controller.signal)}`,
        },
      });
      if (response.status === 404) throw new CatalogError("This title is not available.");
      if (!response.ok) {
        lastError = new CatalogError(`TMDB returned ${response.status}.`);
        throw lastError;
      }
      const body = (await response.json()) as T;
      checkCancelled(signal);
      cache.set(path, { at: Date.now(), value: body });
      if (cache.size > 48) cache.delete(cache.keys().next().value!);
      return body;
    } catch (error) {
      checkCancelled(signal);
      lastError = error;
      if (attempt >= attempts) break;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    }
  }
  throw lastError instanceof Error ? lastError : new CatalogError("TMDB is unreachable.");
}

/** Drop every cached raw TMDB response. */
export function clearRequestCache() {
  cache.clear();
}

// --- mapping -----------------------------------------------------------------

export interface TmdbMedia {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  vote_average?: number;
  media_type?: string;
  genre_ids?: number[];
  genres?: { id: number; name: string }[];
  /** TMDB's explicit adult flag. Kept out of the family catalog. */
  adult?: boolean;
}

export function posterUrl(path: string | null | undefined, size = "w342") {
  return path ? `${IMAGE}/${size}${path}` : null;
}

function yearOf(date: string | undefined) {
  const year = Number(String(date ?? "").slice(0, 4));
  return Number.isFinite(year) && year > 1800 ? year : null;
}

export function toTitle(media: TmdbMedia, fallbackType: RemoteMediaType): RemoteTitle {
  const mediaType: RemoteMediaType =
    media.media_type === "tv" || media.media_type === "movie"
      ? media.media_type
      : fallbackType;
  return {
    tmdbId: media.id,
    mediaType,
    title: media.title || media.name || media.original_title || media.original_name || "Untitled",
    year: yearOf(media.release_date ?? media.first_air_date),
    poster: posterUrl(media.poster_path),
    backdrop: posterUrl(media.backdrop_path, "w1280"),
    overview: media.overview ?? "",
    rating:
      typeof media.vote_average === "number" && media.vote_average > 0
        ? Math.round(media.vote_average * 10) / 10
        : null,
    genres: media.genres?.map((genre) => genre.name) ?? [],
    releaseDate: media.release_date ?? media.first_air_date ?? null,
    certification: null,
  };
}

/** Released, non-person, non-adult entries of a TMDB list response. */
export function isListable(media: TmdbMedia) {
  return (
    media.media_type !== "person" &&
    media.adult !== true &&
    isReleased(media.release_date ?? media.first_air_date)
  );
}

/** The media type a list path implies when an item omits `media_type`. */
export function listMediaType(path: string): RemoteMediaType {
  return path.startsWith("/tv") || path.startsWith("/discover/tv") ? "tv" : "movie";
}
