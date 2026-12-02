import type { ItemCard, TitleDetail } from "@flux/api-client/types";
import type { LocalRecord } from "./library-state";

export interface CatalogSnapshot {
  cards: ItemCard[];
  byId: Map<number, LocalRecord>;
  children: Map<number, LocalRecord[]>;
  series: Map<number, ItemCard>;
}

/** Builds the title grid and record indices from one catalog revision. */
export function buildCatalogSnapshot(records: readonly LocalRecord[]): CatalogSnapshot {
  const movies: ItemCard[] = [];
  const byId = new Map<number, LocalRecord>();
  const children = new Map<number, LocalRecord[]>();
  for (const record of records) {
    byId.set(record.id, record);
    if (record.card.kind === "movie") {
      movies.push({
        ...record.card,
        tmdbId: record.tmdbId ?? record.card.tmdbId ?? null,
        logo: record.logo || record.card.logo || null,
        isAnime: record.isAnime || record.card.isAnime,
        watchlist: Boolean(record.watchlist),
        certification:
          record.certification ?? record.card.certification ?? null,
      });
    } else if (record.card.parentId != null) {
      const group = children.get(record.card.parentId);
      if (group) group.push(record);
      else children.set(record.card.parentId, [record]);
    }
  }
  const series: ItemCard[] = [];
  const seriesById = new Map<number, ItemCard>();
  for (const [id, records] of children) {
    const first = records[0]!;
    const card: ItemCard = {
      ...first.card,
      ...first.seriesMetadata,
      id,
      publicId: `local-${id}`,
      kind: "series",
      name: first.seriesMetadata?.name || first.card.parentTitle!,
      fileId: null,
      parentId: null,
      parentPublicId: null,
      parentTitle: null,
      seasonNumber: null,
      episodeNumber: null,
      tmdbId: records.find((record) => record.tmdbId != null)?.tmdbId ?? first.card.tmdbId ?? null,
      logo: first.logo || first.card.logo || null,
      isAnime: records.some((record) => record.isAnime || record.card.isAnime),
      watchlist: records.some((record) => Boolean(record.watchlist)),
      certification:
        records.find((record) => record.certification)?.certification ??
        first.seriesMetadata?.certification ??
        null,
      watch: records.every((record) => record.card.watch?.played)
        ? { position: 0, duration: null, played: true, percent: 100 }
        : null,
    };
    series.push(card);
    seriesById.set(id, card);
  }
  return { cards: [...movies, ...series], byId, children, series: seriesById };
}

/** Projects a file or a synthetic series from the same snapshot as the grid. */
export function catalogDetail({ byId, children, series }: CatalogSnapshot, id: number): TitleDetail {
  const record = byId.get(id) ?? children.get(id)?.[0];
  if (!record) throw new Error("This title is no longer in your library.");
  const isSeries = record.card.parentId === id;
  const episodeRecords = isSeries ? children.get(id) ?? [] : null;
  const episodes = episodeRecords
    ?.map((episode) => episode.card)
    .sort((a, b) => (a.seasonNumber! - b.seasonNumber!) || (a.episodeNumber! - b.episodeNumber!)) ?? null;
  const knownSeasons = new Map(record.seasons?.map((season) => [season.number, season]));
  for (const episode of episodeRecords ?? []) {
    const number = episode.card.seasonNumber ?? 1;
    if (knownSeasons.has(number)) continue;
    const season = episode.seasons?.find((entry) => entry.number === number);
    if (season) knownSeasons.set(number, season);
  }
  const seasons = episodes
    ? [...new Set(episodes.map((episode) => episode.seasonNumber ?? 1))]
        .sort((a, b) => a - b)
        .map((number) => knownSeasons.get(number) ?? {
          id: number,
          number,
          name: number === 0 ? "Specials" : `Season ${number}`,
        })
    : null;
  const card = isSeries
    ? series.get(id)!
    : { ...record.card, tmdbId: record.tmdbId ?? record.card.tmdbId ?? null, watchlist: Boolean(record.watchlist) };
  return { item: card, logo: record.logo || null, metadata: { overview: card.overview, tagline: record.tagline || null,
    runtime: card.runtime, rating: card.rating, certification: record.certification || null, genres: card.genres },
    cast: record.cast, trailer: record.trailer || null,
    seasons,
    episodes, file: isSeries ? null : { fileId: record.id, itemId: record.id, size: record.file.size,
      container: record.file.name.split(".").at(-1)!, duration: card.watch?.duration || null,
      width: null, height: /(?:2160p|4k|uhd)/i.test(record.file.name) ? 2160 : /1080p/i.test(record.file.name) ? 1080 : /720p/i.test(record.file.name) ? 720 : null, videoCodec: null, videoProfile: null, fps: null, hdr: null,
      audio: [], subtitleCount: 0, analysisStatus: "local", analysisError: null,
      likelyPlayPath: "direct", likelyPlayReason: "Plays the original file on this device" },
    tmdbType: record.card.kind === "episode" ? "tv" : "movie", unmatched: card.matchStatus !== "matched", matchReason: record.metadataError || null };
}
