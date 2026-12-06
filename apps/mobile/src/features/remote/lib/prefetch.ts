import { Image } from "expo-image";
import {
  fetchDetail,
  fetchSeason,
  peekDetail,
  peekSeason,
  type RemoteMediaType,
  type RemoteTitle,
} from "@/features/remote/lib/tmdb";

type ImageJob = { url: string; signal?: AbortSignal };
type DetailJob = {
  key: string;
  mediaType: RemoteMediaType;
  tmdbId: number;
  season: boolean;
  signal?: AbortSignal;
};

const IMAGE_QUEUE_LIMIT = 24;
const DETAIL_QUEUE_LIMIT = 8;
const REQUEST_MEMORY_LIMIT = 512;
const requested = new Set<string>();
const imageQueue: ImageJob[] = [];
const detailQueue: DetailJob[] = [];
const activeDetails = new Map<string, AbortSignal | undefined>();
let imagesInFlight = 0;

function drainImages() {
  while (imagesInFlight < 3 && imageQueue.length) {
    const { url, signal } = imageQueue.shift()!;
    if (signal?.aborted || requested.has(url)) continue;
    requested.add(url);
    if (requested.size > REQUEST_MEMORY_LIMIT)
      requested.delete(requested.values().next().value!);
    imagesInFlight += 1;
    void Image.prefetch(url, { cachePolicy: "memory-disk" })
      .then((success) => { if (!success) requested.delete(url); })
      .catch(() => { requested.delete(url); })
      .finally(() => { imagesInFlight -= 1; drainImages(); });
  }
}

/** Give newer viewport work room by dropping the oldest queued artwork. */
export function prefetchImages(
  urls: (string | null | undefined)[],
  limit = 24,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return;
  let count = 0;
  for (const url of urls) {
    if (count >= Math.min(limit, IMAGE_QUEUE_LIMIT)) break;
    if (!url || requested.has(url)) continue;
    const existing = imageQueue.findIndex((job) => job.url === url);
    if (existing >= 0) imageQueue.splice(existing, 1);
    imageQueue.push({ url, signal });
    if (imageQueue.length > IMAGE_QUEUE_LIMIT) imageQueue.shift();
    count += 1;
  }
  drainImages();
}

async function warmDetail(job: DetailJob) {
  const { mediaType, tmdbId, season, signal } = job;
  const detail = peekDetail(mediaType, tmdbId) ?? await fetchDetail(mediaType, tmdbId, signal);
  prefetchImages([detail.poster, detail.backdrop, detail.logo], 3, signal);
  if (season && detail.seasons.length && !signal?.aborted) {
    // The season request occupies the same worker until it settles.
    const episodes = peekSeason(tmdbId, 1) ?? await fetchSeason(tmdbId, 1, signal);
    prefetchImages(episodes.slice(0, 8).map((episode) => episode.still), 8, signal);
  }
}

function drainDetails() {
  while (activeDetails.size < 2 && detailQueue.length) {
    const next = detailQueue.shift()!;
    if (next.signal?.aborted || activeDetails.has(next.key)) continue;
    activeDetails.set(next.key, next.signal);
    void warmDetail(next)
      .catch(() => {})
      .finally(() => { activeDetails.delete(next.key); drainDetails(); });
  }
}

/** Warm a bounded set of details and optional first seasons near the viewport. */
export function prefetchDetails(
  titles: Pick<RemoteTitle, "mediaType" | "tmdbId">[],
  limit = 8,
  withSeason = false,
  signal?: AbortSignal,
) {
  if (signal?.aborted) return;
  let count = 0;
  for (const { mediaType, tmdbId } of titles) {
    if (count >= Math.min(limit, DETAIL_QUEUE_LIMIT)) break;
    const key = `${mediaType}:${tmdbId}`;
    const cached = peekDetail(mediaType, tmdbId);
    const season = withSeason && mediaType === "tv" && !peekSeason(tmdbId, 1);
    const active = activeDetails.has(key) && !activeDetails.get(key)?.aborted;
    if (active || (cached && (!season || !cached.seasons.length))) continue;
    const existing = detailQueue.findIndex((job) => job.key === key);
    if (existing >= 0) detailQueue.splice(existing, 1);
    detailQueue.push({ key, mediaType, tmdbId, season, signal });
    if (detailQueue.length > DETAIL_QUEUE_LIMIT) detailQueue.shift();
    count += 1;
  }
  drainDetails();
}
