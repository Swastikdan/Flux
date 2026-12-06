/**
 * Pure mapping of a TMDB movie/series detail response (with appended credits,
 * videos, images and regional ratings) to the `RemoteDetail` UI shape.
 */

import { posterUrl, toTitle, type TmdbMedia } from "@/features/remote/lib/tmdb-client";
import type { RemoteDetail, RemoteMediaType } from "@/features/remote/lib/tmdb-types";

export interface TmdbDetail extends TmdbMedia {
  tagline?: string;
  runtime?: number;
  episode_run_time?: number[];
  status?: string;
  external_ids?: { imdb_id?: string | null };
  belongs_to_collection?: { id: number; name?: string } | null;
  release_dates?: {
    results?: {
      iso_3166_1?: string;
      release_dates?: { certification?: string }[];
    }[];
  };
  content_ratings?: {
    results?: { iso_3166_1?: string; rating?: string }[];
  };
  seasons?: { season_number: number; name?: string; episode_count?: number; poster_path?: string | null }[];
  credits?: { cast?: { name: string; character?: string; profile_path?: string | null }[] };
  videos?: {
    results?: {
      site?: string;
      key?: string;
      name?: string;
      type?: string;
      official?: boolean;
      iso_639_1?: string;
    }[];
  };
  images?: {
    logos?: {
      file_path?: string | null;
      iso_639_1?: string | null;
      vote_average?: number;
    }[];
  };
}

function pickTrailer(
  videos: TmdbDetail["videos"],
): RemoteDetail["trailer"] {
  const results = (videos?.results ?? []).filter(
    (video) => video.site === "YouTube" && video.key,
  );
  const ranked = [...results].sort((a, b) => {
    const score = (video: NonNullable<typeof results>[number]) =>
      (video.type === "Trailer" ? 4 : video.type === "Teaser" ? 2 : 0) +
      (video.official ? 2 : 0) +
      (video.iso_639_1 === "en" ? 1 : 0);
    return score(b) - score(a);
  });
  const best = ranked[0];
  return best?.key
    ? {
        provider: best.site ?? "YouTube",
        key: best.key,
        name: best.name || "Trailer",
      }
    : null;
}

function pickLogo(images: TmdbDetail["images"]): string | null {
  const logos = (images?.logos ?? []).filter(
    (logo) => logo.file_path && /\.(png|svg|webp)$/i.test(logo.file_path),
  );
  const ranked = [...logos].sort((a, b) => {
    const score = (logo: NonNullable<typeof logos>[number]) =>
      (logo.iso_639_1 === "en" ? 2 : logo.iso_639_1 == null ? 1 : 0) +
      (logo.vote_average ?? 0) / 10;
    return score(b) - score(a);
  });
  return posterUrl(ranked[0]?.file_path, "w500");
}

function certificatesOf(body: TmdbDetail, mediaType: RemoteMediaType) {
  const certifications: Record<string, string> = {};
  if (mediaType === "tv") {
    for (const entry of body.content_ratings?.results ?? []) {
      if (entry.iso_3166_1 && entry.rating)
        certifications[entry.iso_3166_1] = entry.rating;
    }
  } else {
    for (const entry of body.release_dates?.results ?? []) {
      const rating = entry.release_dates?.find((row) => row.certification)
        ?.certification;
      if (entry.iso_3166_1 && rating)
        certifications[entry.iso_3166_1] = rating;
    }
  }
  return certifications;
}

export function mapDetail(body: TmdbDetail, mediaType: RemoteMediaType): RemoteDetail {
  const base = toTitle(body, mediaType);
  const certifications = certificatesOf(body, mediaType);
  return {
    ...base,
    certifications,
    certification:
      certifications.US ?? Object.values(certifications)[0] ?? null,
    imdbId: body.external_ids?.imdb_id ?? null,
    tagline: body.tagline?.trim() || null,
    runtime: body.runtime ?? body.episode_run_time?.[0] ?? null,
    status: body.status ?? null,
    logo: pickLogo(body.images),
    trailer: pickTrailer(body.videos),
    seasons: (body.seasons ?? [])
      .filter((season) => season.season_number > 0)
      .map((season) => ({
        number: season.season_number,
        name: season.name ?? `Season ${season.season_number}`,
        episodes: season.episode_count ?? 0,
        poster: posterUrl(season.poster_path),
      })),
    cast: (body.credits?.cast ?? []).slice(0, 12).map((member) => ({
      name: member.name,
      character: member.character ?? null,
      photo: posterUrl(member.profile_path, "w185"),
    })),
    collection: body.belongs_to_collection?.id
      ? {
          id: body.belongs_to_collection.id,
          name: body.belongs_to_collection.name?.trim() || "Collection",
        }
      : null,
  };
}
