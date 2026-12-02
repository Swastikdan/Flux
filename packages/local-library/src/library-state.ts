import type { ItemCard, SkipSegments, SubtitleTrack, TitleDetail } from "@flux/api-client/types";
import type { LibraryKind } from "@flux/media-core";

/** The persisted local catalog and the storage and metadata adapters it uses. */
export interface LocalFile {
  uri: string;
  name: string;
  relativePath: string;
  directoryUri?: string;
  size: number;
  modified: number;
}
export interface LocalRoot { uri: string; name: string; kind: LibraryKind; singleFile?: boolean; unavailable?: boolean }
export interface LocalRecord {
  id: number;
  root: string;
  file: LocalFile;
  card: ItemCard;
  metadataAt: number;
  skips?: SkipSegments;
  skipsAt?: number;
  tmdbId?: number;
  discoveryVersion?: number;
  collection?: { id: number; name: string } | null;
  cast: TitleDetail["cast"];
  metadataVersion?: number;
  /** Filename-parser rules version this record was identified with. */
  parserVersion?: number;
  metadataError?: string;
  logo?: string | null;
  tagline?: string | null;
  certification?: string | null;
  trailer?: TitleDetail["trailer"];
  seasons?: NonNullable<TitleDetail["seasons"]>;
  seriesMetadata?: Partial<ItemCard>;
  manualIdentity?: boolean;
  identityRevision?: number;
  externalSubtitles?: SubtitleTrack[];
  isAnime?: boolean;
  watchlist?: boolean;
  /** When the watch state last changed (ms epoch), so sync can tell newer from older. */
  watchAt?: number;
  /** When the watchlist flag last changed (ms epoch). */
  watchlistAt?: number;
}
/** A user edit that optional sync mirrors to other devices. */
export interface UserStateChange {
  type: "watch" | "watchlist";
  records: LocalRecord[];
}
export interface MetadataSettings {
  language: string; region: string; posterSize: string; markersEnabled: boolean;
}
export const defaultMetadataSettings: MetadataSettings = { language: "en-US", region: "US", posterSize: "w780", markersEnabled: true };
export interface LocalState {
  version: 1;
  nextId: number;
  roots: LocalRoot[];
  records: LocalRecord[];
  missingFiles?: LocalRecord[];
  series: Record<string, number>;
  excluded?: string[];
  metadataSettings?: MetadataSettings;
}
export interface LocalIO {
  load(): Promise<LocalState | null>;
  save(state: LocalState): Promise<void>;
  /**
   * Optional faster save: the header (state without `records`) and each record
   * already serialized, so the library is stringified once per save instead of
   * deep-cloned and stringified again by the store.
   */
  saveSerialized?(header: string, records: Map<number, string>): Promise<void>;
  /** Reject on any incomplete walk. A missing permission must never erase a library. */
  walk(root: LocalRoot): Promise<LocalFile[]>;
  metadata(record: LocalRecord): Promise<Partial<LocalRecord> | null>;
  markers?(record: LocalRecord): Promise<SkipSegments | null>;
  deleteFile?(uri: string): Promise<void>;
}
