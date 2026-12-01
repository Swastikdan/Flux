/**
 * TMDB access for the on-device library: the de-duplicated request cache,
 * cached artwork downloads, record metadata and manual title search.
 * Library settings are passed in so this module never imports the runtime.
 */

import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import type {
  LocalRecord,
  MetadataSettings,
} from "@flux/local-library/library";
import { fetchMetadata } from "@flux/local-library/metadata";
import type { TitleSearchResult } from "@/core/client/client-provider";
import { connectivity } from "@/shared/lib/connectivity";

const tokenKey = "flux.local.tmdb-token";
const imageDirectory = new Directory(Paths.document, "library-artwork");
const requests = new Map<string, Promise<unknown>>();

/** Forget cached TMDB responses so the next read hits the network. */
export function clearTmdbRequests() {
  requests.clear();
}

/** GET a TMDB path, sharing and caching the request per token and path. */
export async function tmdb<T = unknown>(path: string, token: string): Promise<T> {
  const key = `${token}:${path}`;
  let request = requests.get(key);
  if (!request) {
    request = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://api.themoviedb.org/3${path}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`TMDB returned ${response.status}`);
        return await response.json();
      } finally {
        clearTimeout(timer);
      }
    })();
    requests.set(key, request);
    if (requests.size > 256) requests.delete(requests.keys().next().value!);
    request.catch(() => requests.delete(key));
  }
  return request as Promise<T>;
}

async function downloadArtwork(path: string | null | undefined, size: string) {
  if (!path) return null;
  imageDirectory.create({ intermediates: true, idempotent: true });
  const destination = new File(
    imageDirectory,
    `${size}-${path.replace(/[^a-zA-Z0-9._-]/g, "")}`,
  );
  if (!destination.exists || !destination.size) {
    const temporary = new File(imageDirectory, destination.name + ".part");
    try {
      await File.downloadFileAsync(
        `https://image.tmdb.org/t/p/${size}${path}`,
        temporary,
        { idempotent: true },
      );
      if (!temporary.size) throw new Error("Artwork download was empty");
      await temporary.move(destination, { overwrite: true });
    } finally {
      if (temporary.uri !== destination.uri && temporary.exists)
        temporary.delete();
    }
  }
  return destination.uri;
}

const imageDownloads = new Map<string, Promise<string | null>>();
async function artwork(path: string | null | undefined, size: string) {
  if (!path) return null;
  const key = `${size}:${path}`;
  let download = imageDownloads.get(key);
  if (!download) {
    download = downloadArtwork(path, size).finally(() =>
      imageDownloads.delete(key),
    );
    imageDownloads.set(key, download);
  }
  return download;
}

export const bundledMetadata = !!Constants.expoConfig?.extra?.tmdbToken;

/** The bundled TMDB token, else one saved on the device. */
export async function token() {
  return (
    Constants.expoConfig?.extra?.tmdbToken ||
    (await SecureStore.getItemAsync(tokenKey))
  );
}

/** TMDB metadata for a library record; `null` while offline. */
export async function metadata(
  record: LocalRecord,
  settings: MetadataSettings,
): Promise<Partial<LocalRecord> | null> {
  if (connectivity.getSnapshot() !== true) return null;
  const key = await token();
  if (!key) throw new Error("This build has no TMDB configuration.");
  return fetchMetadata(record, {
    request: (path) => tmdb(path, key),
    artwork,
    settings,
  });
}

/**
 * Manual match search. Accepts a TMDB id or URL, and treats a year in the
 * query as a release-year filter, retrying without it when nothing matches.
 */
export async function searchTitles(
  query: string,
  kind: "movies" | "tv",
  settings: MetadataSettings,
) {
  const key = await token();
  if (!key) throw new Error("TMDB is not configured in this build.");
  const trimmed = query.trim();
  const directId = trimmed.match(
    /^(?:https?:\/\/(?:www\.)?themoviedb\.org\/(?:movie|tv)\/)?(\d+)/i,
  );
  if (directId) {
    try {
      const explicit = await tmdb<TitleSearchResult>(
        `/${kind === "movies" ? "movie" : "tv"}/${directId[1]}?language=${settings.language}`,
        key,
      );
      if (explicit && explicit.id) return [explicit];
    } catch {}
  }
  const yearMatch = trimmed.match(/\b((?:19|20)\d{2})\b/);
  const cleanQuery =
    yearMatch && trimmed.length > 5
      ? trimmed.replace(new RegExp(`\\b${yearMatch[1]}\\b`, "g"), "").trim()
      : trimmed;
  const params: Record<string, string> = {
    query: cleanQuery || trimmed,
    include_adult: "false",
    language: settings.language,
    region: settings.region,
  };
  if (yearMatch) {
    if (kind === "movies") params.primary_release_year = yearMatch[1];
    else params.first_air_date_year = yearMatch[1];
  }
  const response = await tmdb<{ results?: TitleSearchResult[] }>(
    `/search/${kind === "movies" ? "movie" : "tv"}?${new URLSearchParams(params)}`,
    key,
  );
  if (response.results?.length) return response.results;
  if (yearMatch && cleanQuery) {
    const fallback = await tmdb<{ results?: TitleSearchResult[] }>(
      `/search/${kind === "movies" ? "movie" : "tv"}?${new URLSearchParams({
        query: trimmed,
        include_adult: "false",
        language: settings.language,
        region: settings.region,
      })}`,
      key,
    );
    return fallback.results || [];
  }
  return response.results || [];
}
