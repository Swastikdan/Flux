import type { LibraryFilters } from "@/core/library/library-filters";
import type { HomePayload, ItemCard, Playability, SkipSegments, TitleDetail, } from "@flux/api-client/types";
export type { HomePayload, ItemCard, Playability, SkipSegments, TitleDetail, Watch } from "@flux/api-client/types";
export interface TitleIdentity {
    kind: "movies" | "tv";
    title: string;
    tmdbId?: number;
    season?: number;
    episode?: number;
}
/** In-process catalog contract. Implementations never connect to a Flux server. */
export abstract class LocalCatalog {
    abstract home(signal?: AbortSignal, publish?: (value: HomePayload) => void): Promise<HomePayload>;
    abstract items(kind: "all" | "movie" | "series", offset?: number, sort?: string, signal?: AbortSignal, unwatched?: boolean, filters?: LibraryFilters, publish?: (value: { items: ItemCard[] }) => void): Promise<{
        items: ItemCard[];
    }>;
    readDetail?(id: string | number): TitleDetail | null;
    abstract detail(id: string | number, signal?: AbortSignal): Promise<TitleDetail>;
    abstract deleteItem(id: string | number): Promise<{
        ok: boolean;
    }>;
    abstract search(query: string, signal?: AbortSignal, publish?: (value: { titles: ItemCard[]; episodes: ItemCard[] }) => void): Promise<{
        titles: ItemCard[];
        episodes: ItemCard[];
    }>;
    abstract skips(fileId: number): Promise<SkipSegments>;
    abstract progress(itemId: number, position: number, duration?: number, played?: boolean): Promise<{
        ok: boolean;
    }>;
    abstract watched(itemId: number, played: boolean): Promise<{
        ok: boolean;
    }>;
    abstract setEpisodesWatched(ids: readonly number[], played: boolean): Promise<void>;
    abstract clearWatch(itemId: number): Promise<{
        ok: boolean;
    }>;
    abstract setWatchlist(itemId: number, watchlisted: boolean): Promise<{
        ok: boolean;
    }>;
    /** Movies and series the viewer saved to their local watchlist. */
    abstract watchlist(signal?: AbortSignal): Promise<ItemCard[]>;
    abstract play(fileId: number): Promise<Playability>;
    abstract stream(fileId: number): string;
    /**
     * A live, scaled-down stream of a server file starting at `start` seconds,
     * or null when this catalog has no server conversion (device files).
     */
    qualityStream(_fileId: number, _quality: string, _start: number, _audioIndex: number): string | null {
        return null;
    }
    /** Optional request headers for authenticated stream sources. */
    streamHeaders(_fileId: number): Record<string, string> | undefined {
        return undefined;
    }
    /** The same title in another connected catalog, when one exists. */
    alternateSource(_item: ItemCard): ItemCard | null {
        return null;
    }
    abstract subtitle(fileId: number, uri: string, signal?: AbortSignal): Promise<string>;
    abstract titlesByPerson(): Map<string, ItemCard[]>;
    /** Local titles keyed by `tv:123` / `movie:123` for hybrid matching. */
    abstract titlesByTmdb(): Map<string, ItemCard>;
    titleByTmdb(key: string): ItemCard | undefined {
        return this.titlesByTmdb().get(key);
    }
    abstract collections(): {
        id: number;
        name: string;
        count: number;
        poster: string | null;
    }[];
    abstract counts(): {
        movie: number;
        series: number;
    };
    abstract collectionItems(id: number): ItemCard[];
    abstract episodes(id: number): ItemCard[];
    abstract report(filter: "all" | "review" | "files"): ItemCard[];
    abstract titleFile(id: number): {
        name: string;
        metadataAt?: number;
        metadataError?: string;
        seasonNumber: number | null | undefined;
        episodeNumber: number | null | undefined;
    } | undefined;
    abstract libraryStatus(): {
        fileCount: number;
        reviewCount: number;
        markerCount: number;
    };
    abstract fileVersion(fileId: number): string;
    abstract identify(id: number, identity: TitleIdentity): Promise<void>;
    abstract removeTitle(id: number): Promise<void>;
    private images = new Map<string, {
        uri: string;
        headers?: Record<string, string>;
    }>();
    image(path: string | null) {
        if (!path || !/^(file:|content:|https:)/.test(path))
            return undefined;
        let image = this.images.get(path);
        if (!image) {
            image = { uri: path };
            this.images.set(path, image);
        }
        return image;
    }
}
