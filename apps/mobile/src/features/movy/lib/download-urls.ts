/**
 * Persisted cache of signed Movy download URLs, so retrying or resuming a
 * download does not spend another provider credit before the link expires.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import type { MovyDownloadRecord } from "@/features/movy/lib/types";

const URLS_KEY = "flux.movy.urls";

export interface CachedUrl {
  url: string;
  filename: string;
  quality: string;
  expiresAt: number;
}

let urlCache = new Map<string, CachedUrl>();
let urlCacheLoaded = false;

function saveUrlCache() {
  const payload: Record<string, CachedUrl> = {};
  for (const [key, value] of urlCache) payload[key] = value;
  void AsyncStorage.setItem(URLS_KEY, JSON.stringify(payload)).catch(() => {});
}

export async function loadUrlCache() {
  if (urlCacheLoaded) return;
  urlCacheLoaded = true;
  try {
    const raw = await AsyncStorage.getItem(URLS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CachedUrl>) : {};
    const now = Date.now();
    for (const [key, value] of Object.entries(parsed)) {
      if (value?.url && value.expiresAt > now) urlCache.set(key, value);
    }
  } catch {
    // A broken cache only costs one extra credit.
  }
}

export function cachedUrl(key: string) {
  const value = urlCache.get(key);
  if (!value) return null;
  if (value.expiresAt <= Date.now()) {
    urlCache.delete(key);
    return null;
  }
  return value;
}

/** Cache a signed URL until the provider's reset time, else for six hours. */
export function cacheUrl(key: string, value: Omit<CachedUrl, "expiresAt">, resetAt: string | null) {
  const reset = resetAt ? Date.parse(resetAt) : Number.NaN;
  const fallback = Date.now() + 6 * 60 * 60_000;
  urlCache.set(key, {
    ...value,
    expiresAt:
      Number.isFinite(reset) && reset > Date.now() ? reset : fallback,
  });
  saveUrlCache();
}

/** Drop one cached URL, e.g. once its file is downloaded. */
export function forgetUrl(key: string) {
  urlCache.delete(key);
  saveUrlCache();
}

export function clearUrlCache() {
  urlCache = new Map();
  void AsyncStorage.removeItem(URLS_KEY).catch(() => {});
}

/** The cache key for a record's media, episode and quality. */
export function downloadUrlKey(record: MovyDownloadRecord) {
  return [
    record.mediaType,
    record.tmdbId,
    record.season ?? 0,
    record.episode ?? 0,
    record.quality,
  ].join(":");
}
