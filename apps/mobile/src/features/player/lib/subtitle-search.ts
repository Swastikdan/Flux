import type { Playability } from "@/core/library/catalog-api";
import { fetchDetail } from "@/features/remote/lib/tmdb";
import {
  DEFAULT_SUBTITLE_LIMIT,
  parseSubtitleResults,
  subtitleUrlOk,
  type SubtitleSearchResult,
} from "@flux/media-core";
import { parseVtt } from "@/features/player/lib/subtitles";

export type SubtitleResult = SubtitleSearchResult;

export async function searchSubtitles(file: Playability, signal: AbortSignal): Promise<SubtitleResult[]> {
  if (!file.tmdbId || !file.mediaType) {
    throw new Error("Identify this title in Library Report before searching for subtitles.");
  }
  const detail = await fetchDetail(file.mediaType, file.tmdbId, signal);
  if (!detail.imdbId || !/^tt\d+$/.test(detail.imdbId)) {
    throw new Error("No IMDb match was found for this title.");
  }
  const series = file.mediaType === "tv";
  if (series && (file.seasonNumber == null || file.episodeNumber == null)) {
    throw new Error("Identify the season and episode before searching for subtitles.");
  }
  const id = series ? `${detail.imdbId}:${file.seasonNumber}:${file.episodeNumber}` : detail.imdbId;
  const response = await fetch(`https://opensubtitles-v3.strem.io/subtitles/${series ? "series" : "movie"}/${id}.json`, { signal });
  if (!response.ok) throw new Error("Couldn’t reach OpenSubtitles. Try again.");
  return parseSubtitleResults(await response.json(), { limit: DEFAULT_SUBTITLE_LIMIT });
}

export async function downloadSubtitle(result: SubtitleResult, signal: AbortSignal) {
  if (!subtitleUrlOk(result.url)) throw new Error("Invalid subtitle download link.");
  const response = await fetch(result.url, { signal });
  const maximum = 2 * 1024 * 1024;
  if (!response.ok || Number(response.headers.get("content-length")) > maximum) {
    throw new Error("Couldn’t download this subtitle.");
  }
  const text = await response.text();
  if (text.length > maximum || !parseVtt(text).length) throw new Error("This result isn’t a readable subtitle file.");
  return text;
}
