/**
 * Shared TMDB catalog types, family-filter options and the catalog error.
 * Pure: no network or cache state lives here.
 */

import { familyAllows } from "@/core/content/audience";
import { isReleased } from "@/core/content/release";

export type RemoteMediaType = "movie" | "tv";

export interface RemoteTitle {
  tmdbId: number;
  mediaType: RemoteMediaType;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  rating: number | null;
  genres: string[];
  imdbId?: string | null;
  /** TMDB release date (movies) or first-air date (TV). */
  releaseDate?: string | null;
  /** Age rating for the selected region, when a detail response resolved it. */
  certification?: string | null;
  /** The TMDB movie collection this title belongs to, when known. */
  collection?: { id: number; name: string } | null;
}

/** Region and maturity settings used to filter the online catalog. */
export interface RemoteCatalogOptions {
  maxAge?: number | null;
  blockUnrated?: boolean;
  region?: string;
}

export function remoteCatalogOptions(options: RemoteCatalogOptions = {}) {
  return {
    maxAge: options.maxAge ?? null,
    blockUnrated: options.blockUnrated ?? true,
    region: (options.region || "US").toUpperCase(),
  };
}

export function remoteOptionsKey(options: RemoteCatalogOptions = {}) {
  const value = remoteCatalogOptions(options);
  // Keep the pre-existing cache slot for the unrestricted catalog so a cold
  // launch still paints the last saved rows. Family shelves get their own key.
  if (value.maxAge == null) return "latest";
  return `family:${value.maxAge}:${value.blockUnrated ? "rated" : "all"}:${value.region}`;
}

export interface RemoteSeason {
  number: number;
  name: string;
  episodes: number;
  poster: string | null;
}

export interface RemoteEpisode {
  number: number;
  season: number;
  title: string;
  overview: string;
  still: string | null;
  runtime: number | null;
  airDate: string | null;
}

export interface RemoteDetail extends RemoteTitle {
  tagline: string | null;
  runtime: number | null;
  status: string | null;
  logo: string | null;
  trailer: { provider: string; key: string; name: string } | null;
  seasons: RemoteSeason[];
  cast: { name: string; character: string | null; photo: string | null }[];
  /** The TMDB movie collection this title belongs to, when there is one. */
  collection: { id: number; name: string } | null;
  /** Every regional certificate TMDB returned, keyed by ISO country code. */
  certifications: Record<string, string>;
}

export interface RemoteCollection {
  id: number;
  name: string;
  overview: string;
  poster: string | null;
  backdrop: string | null;
  parts: RemoteTitle[];
}

export interface RemoteHome {
  featured: RemoteTitle | null;
  rows: { key: string; title: string; items: RemoteTitle[] }[];
}

/** Pick the certificate for a region, falling back to the US rating. */
export function certificationFor(
  title: Pick<RemoteTitle, "certification"> & {
    certifications?: Record<string, string>;
  },
  region = "US",
) {
  const code = (region || "US").toUpperCase();
  return (
    title.certifications?.[code] ??
    title.certifications?.US ??
    title.certification ??
    null
  );
}

/** Whether a title is released and passes the family filter in `options`. */
export function remoteAllowed(
  title: Pick<RemoteTitle, "releaseDate" | "certification"> & {
    certifications?: Record<string, string>;
  },
  options: RemoteCatalogOptions = {},
) {
  const value = remoteCatalogOptions(options);
  if (!isReleased(title.releaseDate)) return false;
  if (value.maxAge == null) return true;
  return familyAllows(
    certificationFor(title, value.region),
    value.maxAge <= 7 ? "little" : value.maxAge <= 10 ? "older" : "teen",
    value.blockUnrated,
  );
}

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}
