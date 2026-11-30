/**
 * Stable, device-independent title keys.
 *
 * Local ids differ on every device and server, so synced records are keyed by
 * what the title *is*: its TMDB identity when matched, otherwise a normalized
 * name + year. Two devices that matched the same file the same way produce
 * the same key without talking to each other.
 *
 *   tmdb:movie:603            a matched movie
 *   tmdb:tv:1399              a matched series (flags, collections)
 *   tmdb:tv:1399:s1e2         an episode of a matched series (progress)
 *   name:movie:the-matrix:1999
 *   name:tv:some-show         an unmatched series
 *   name:tv:some-show:s1e2
 */

export interface TitleIdentity {
  kind: "movie" | "series" | "episode" | string;
  /** TMDB id of this movie or series. Ignored for episodes. */
  tmdbId?: number | null;
  /** TMDB id of the parent series, for episodes. */
  seriesTmdbId?: number | null;
  name?: string | null;
  /** Parent series title, for episodes. */
  seriesName?: string | null;
  year?: number | null;
  season?: number | null;
  episode?: number | null;
}

export function slug(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function episodeSuffix(season: number | null | undefined, episode: number | null | undefined) {
  if (typeof season !== "number" || !Number.isInteger(season) || season < 0) return null;
  if (!positive(episode)) return null;
  return `s${season}e${episode}`;
}

/** Key for a playable or browsable title, or null when it cannot be identified. */
export function titleKey(title: TitleIdentity): string | null {
  if (title.kind === "episode") {
    const suffix = episodeSuffix(title.season, title.episode);
    if (!suffix) return null;
    if (positive(title.seriesTmdbId)) return `tmdb:tv:${title.seriesTmdbId}:${suffix}`;
    const series = slug(title.seriesName ?? "");
    return series ? `name:tv:${series}:${suffix}` : null;
  }
  const tv = title.kind === "series" || title.kind === "tv" || title.kind === "show";
  if (positive(title.tmdbId)) return `tmdb:${tv ? "tv" : "movie"}:${title.tmdbId}`;
  const name = slug(title.name ?? "");
  if (!name) return null;
  if (tv) return `name:tv:${name}`;
  return positive(title.year) ? `name:movie:${name}:${title.year}` : `name:movie:${name}`;
}

export interface ParsedKey {
  source: "tmdb" | "name";
  media: "movie" | "tv";
  id: string;
  year?: number;
  season?: number;
  episode?: number;
}

export function parseTitleKey(key: string): ParsedKey | null {
  const parts = key.split(":");
  const [source, media] = parts;
  if ((source !== "tmdb" && source !== "name") || (media !== "movie" && media !== "tv")) return null;
  const id = parts[2];
  if (!id) return null;
  const parsed: ParsedKey = { source, media, id };
  const rest = parts[3];
  if (rest) {
    const episode = /^s(\d+)e(\d+)$/.exec(rest);
    if (episode && media === "tv") {
      parsed.season = Number(episode[1]);
      parsed.episode = Number(episode[2]);
    } else if (/^\d{4}$/.test(rest) && media === "movie") {
      parsed.year = Number(rest);
    } else return null;
  }
  return parsed;
}

/** Series key that an episode key belongs to (`tmdb:tv:1:s1e2` → `tmdb:tv:1`). */
export function seriesKeyOf(key: string) {
  const parsed = parseTitleKey(key);
  if (!parsed || parsed.media !== "tv" || parsed.season === undefined) return null;
  return `${parsed.source}:tv:${parsed.id}`;
}
