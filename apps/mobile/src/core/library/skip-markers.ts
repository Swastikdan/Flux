/**
 * Intro/outro skip markers for library records: AniSkip (via Jikan's MAL id)
 * for anime episodes, then IntroDB by IMDb id for everything else.
 */

import { localSegments, type LocalRecord } from "@flux/local-library/library";
import { connectivity } from "@/shared/lib/connectivity";
import { tmdb, token } from "@/core/library/local-metadata";

interface AnimeSkipTimes {
  found?: boolean;
  results?: { skipType: string; interval?: { startTime: number; endTime: number } }[];
}

async function animeSkipMarkers(title: string, episodeNumber: number) {
  try {
    const jikanController = new AbortController();
    const jikanTimer = setTimeout(() => jikanController.abort(), 3500);
    const jikanRes = await fetch(
      `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&limit=1`,
      { signal: jikanController.signal },
    );
    clearTimeout(jikanTimer);
    if (!jikanRes.ok) return null;
    const jikanData = (await jikanRes.json()) as { data?: { mal_id?: number }[] };
    const malId = jikanData.data?.[0]?.mal_id;
    if (!malId) return null;
    const skipController = new AbortController();
    const skipTimer = setTimeout(() => skipController.abort(), 3500);
    const skipRes = await fetch(
      `https://api.aniskip.com/v2/skip-times/${malId}/${episodeNumber}?types[]=op&types[]=ed`,
      { signal: skipController.signal },
    );
    clearTimeout(skipTimer);
    if (!skipRes.ok) return null;
    const skipData = (await skipRes.json()) as AnimeSkipTimes;
    if (!skipData.found || !Array.isArray(skipData.results)) return null;
    const intro = skipData.results.find((result) => result.skipType === "op")?.interval;
    const outro = skipData.results.find((result) => result.skipType === "ed")?.interval;
    return localSegments({
      intro: intro ? { start: intro.startTime, end: intro.endTime } : null,
      outro: outro ? { start: outro.startTime, end: outro.endTime } : null,
      recap: null,
    });
  } catch {
    return null;
  }
}

/** Skip segments for a record; `null` while offline or without a TMDB match. */
export async function markers(record: LocalRecord) {
  if (connectivity.getSnapshot() !== true) return null;
  if (record.isAnime && record.card.episodeNumber != null) {
    const animeTitle = record.card.parentTitle || record.card.name;
    const animeMarkers = await animeSkipMarkers(
      animeTitle,
      record.card.episodeNumber,
    );
    if (animeMarkers && (animeMarkers.intro || animeMarkers.outro))
      return animeMarkers;
  }
  const accessToken = await token();
  if (!accessToken || !record.tmdbId) return null;
  const episode = record.card.kind === "episode";
  const ids = await tmdb<{ imdb_id?: string | null }>(
    `/${episode ? "tv" : "movie"}/${record.tmdbId}/external_ids`,
    accessToken,
  );
  if (!ids.imdb_id) return { intro: null, recap: null, outro: null };
  const params = new URLSearchParams({ imdb_id: ids.imdb_id });
  if (episode) {
    params.set("season", String(record.card.seasonNumber));
    params.set("episode", String(record.card.episodeNumber));
  } else params.set("is_movie", "true");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(`https://api.introdb.app/segments?${params}`, {
      signal: controller.signal,
    });
    if (response.status === 404)
      return { intro: null, recap: null, outro: null };
    if (!response.ok)
      throw new Error("Skip markers are temporarily unavailable");
    return localSegments(await response.json());
  } finally {
    clearTimeout(timer);
  }
}
