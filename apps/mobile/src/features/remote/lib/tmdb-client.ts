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

async function token(): Promise<string> {
  if (resolvedToken) return resolvedToken;
  const bundled =
    (Constants.expoConfig?.extra?.tmdbToken as string | undefined) ||
    process.env.EXPO_PUBLIC_TMDB_TOKEN ||
    process.env.EXPO_PUBLIC_TMDB_ACCESS_TOKEN;
  const stored = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  const value = bundled || stored || "";
  if (!value) throw new CatalogError("This build has no TMDB configuration.");
  resolvedToken = value;
  return value;
}

const cache = new Map<string, { at: number; value: unknown }>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET a TMDB path with a 12s timeout, 5xx/network retries and a 10 min cache. */
export async function get<T>(path: string, signal?: AbortSignal, attempts = 2): Promise<T> {
  const cached = cache.get(path);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value as T;

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    if (attempt > 0) await sleep(300 * 2 ** (attempt - 1));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const forward = () => controller.abort();
    signal?.addEventListener("abort", forward, { once: true });
    try {
      const response = await fetch(`${BASE}${path}`, {
        signal: controller.signal,
        headers: {
          accept: "application/json",
          authorization: `Bearer ${await token()}`,
        },
      });
      if (response.status === 404) throw new CatalogError("This title is not available.");
      if (!response.ok) {
        lastError = new CatalogError(`TMDB returned ${response.status}.`);
        if (response.status >= 500 && attempt < attempts) continue;
        throw lastError;
      }
      const body = (await response.json()) as T;
      cache.set(path, { at: Date.now(), value: body });
      if (cache.size > 48) cache.delete(cache.keys().next().value!);
      return body;
    } catch (error) {
      if (signal?.aborted) throw new CatalogError("Cancelled.");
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
