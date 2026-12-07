/**
 * `ServerCatalog` serves a paired Flux Server through the local catalog
 * interface. Server ids are shifted into their own range (`ids.ts`); payload
 * mapping lives in `server-mapping.ts`.
 */

import type {
  ItemCard as ApiItemCard,
  Playability as ApiPlayability,
  TitleDetail as ApiTitleDetail,
} from "@flux/api-client/types";
import type { LibraryFilters } from "@/core/library/library-filters";
import {
  LocalCatalog,
  type HomePayload,
  type ItemCard,
  type Playability,
  type SkipSegments,
  type TitleDetail,
  type TitleIdentity,
} from "@/core/library/catalog-api";
import { serverFileId, serverItemId } from "@/core/server/ids";
import {
  detailId,
  localId,
  mapServerDetail,
  mapServerPlayability,
} from "@/core/server/server-mapping";
import {
  serverAuthHeaders,
  serverJson,
  serverMediaUrl,
  serverText,
  ServerUnauthorizedError,
  type ServerSession,
} from "@/core/server/transport";

export {
  SERVER_ID_OFFSET,
  isServerId,
  serverFileId,
  serverItemId,
  serverSourceId,
} from "@/core/server/ids";

/** A description page fetched from the server, cached for repeat visits. */
interface CachedDetail {
  detail: TitleDetail;
  serverItemId: number;
}

export class ServerCatalog extends LocalCatalog {
  private details = new Map<string, CachedDetail>();
  private tmdb = new Map<string, ItemCard>();
  private countsCache = { movie: 0, series: 0 };

  constructor(
    readonly session: ServerSession,
    private readonly onUnauthorized: () => void,
  ) {
    super();
  }

  private auth() {
    return serverAuthHeaders(this.session);
  }

  private media(path: string | null | undefined) {
    if (!path) return null;
    return path.startsWith("/api/") ? serverMediaUrl(this.session, path) : path;
  }

  private card(card: ApiItemCard): ItemCard {
    const mapped: ItemCard = {
      ...card,
      id: serverItemId(card.id),
      fileId: card.fileId == null ? null : serverFileId(card.fileId),
      parentId: card.parentId == null ? null : serverItemId(card.parentId),
      playFileId:
        card.playFileId == null ? null : serverFileId(card.playFileId),
      poster: this.media(card.poster),
      backdrop: this.media(card.backdrop),
      logo: this.media(card.logo),
      still: this.media(card.still),
      source: "server",
    };
    if (mapped.tmdbId != null) {
      const key = `${mapped.kind === "series" ? "tv" : "movie"}:${mapped.tmdbId}`;
      this.tmdb.delete(key);
      this.tmdb.set(key, mapped);
      if (this.tmdb.size > 1024) this.tmdb.delete(this.tmdb.keys().next().value!);
    }
    return mapped;
  }

  private mapDetail(raw: ApiTitleDetail): TitleDetail {
    const detail = mapServerDetail(
      raw,
      (card) => this.card(card),
      (path) => this.media(path),
    );
    this.rememberDetail(String(detail.item.publicId), {
      detail,
      serverItemId: raw.item.id,
    });
    return detail;
  }

  private rememberDetail(key: string, value: CachedDetail) {
    this.details.delete(key);
    this.details.set(key, value);
    if (this.details.size > 64) this.details.delete(this.details.keys().next().value!);
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    try {
      return await serverJson<T>(this.session, path, init);
    } catch (error) {
      if (!init?.signal?.aborted && error instanceof ServerUnauthorizedError) this.onUnauthorized();
      throw error;
    }
  }

  override image(path: string | null) {
    if (!path) return undefined;
    const absolute = this.media(path);
    if (!absolute) return undefined;
    if (absolute.startsWith(`${this.session.address}/api/`))
      return { uri: absolute, headers: this.auth() };
    return super.image(absolute);
  }

  override async home(signal?: AbortSignal): Promise<HomePayload> {
    if (signal?.aborted) throw new Error("Request cancelled");
    const payload = await this.request<{
      featured: ApiItemCard | null;
      rows: { key: string; title: string; items: ApiItemCard[] }[];
    }>("/api/home", { signal });
    return {
      featured: payload.featured ? this.card(payload.featured) : null,
      rows: payload.rows.map((row) => ({
        ...row,
        items: row.items.map((item) => this.card(item)),
      })),
    };
  }

  override async items(
    kind: "all" | "movie" | "series",
    offset = 0,
    sort = "name",
    signal?: AbortSignal,
    unwatched = false,
    filters?: LibraryFilters,
  ) {
    if (signal?.aborted) throw new Error("Request cancelled");
    const query = new URLSearchParams();
    if (kind !== "all") query.set("kind", kind);
    query.set("offset", String(offset));
    query.set("limit", "60");
    query.set(
      "sort",
      sort === "recent" ? "added" : sort === "name" ? "name" : sort,
    );
    if (unwatched) query.set("unwatched", "true");
    if (filters?.genre) query.set("genre", filters.genre);
    if (filters?.maxRuntime)
      query.set("maxRuntime", String(filters.maxRuntime));
    const payload = await this.request<{ items: ApiItemCard[] }>(
      `/api/items?${query.toString()}`, { signal },
    );
    return { items: payload.items.map((item) => this.card(item)) };
  }

  override readDetail(id: string | number) {
    return this.details.get(String(id))?.detail ?? null;
  }

  override async detail(id: string | number, signal?: AbortSignal) {
    if (signal?.aborted) throw new Error("Request cancelled");
    const key = String(id);
    const cached = this.details.get(key);
    if (cached) return cached.detail;
    const raw = await this.request<ApiTitleDetail>(
      `/api/items/${encodeURIComponent(String(detailId(id)))}`, { signal },
    );
    return this.mapDetail(raw);
  }

  override async deleteItem(_id: string | number): Promise<{ ok: boolean }> {
    throw new Error("Server titles are managed on the Flux Server.");
  }

  override async search(query: string, signal?: AbortSignal) {
    if (signal?.aborted) throw new Error("Request cancelled");
    const payload = await this.request<{
      titles: ApiItemCard[];
      episodes: ApiItemCard[];
    }>(`/api/search?q=${encodeURIComponent(query)}`, { signal });
    return {
      titles: payload.titles.map((item) => this.card(item)),
      episodes: payload.episodes.map((item) => this.card(item)),
    };
  }

  override async skips(fileId: number): Promise<SkipSegments> {
    const value = await this.request<SkipSegments & { enabled?: boolean }>(
      `/api/skip-segments/${localId(fileId)}`,
    );
    return {
      intro: value.intro ?? null,
      recap: value.recap ?? null,
      outro: value.outro ?? null,
    };
  }

  override async progress(
    itemId: number,
    position: number,
    duration?: number,
    played = false,
  ) {
    await this.request<{ ok: boolean }>("/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: localId(itemId),
        position,
        duration,
        played,
      }),
    });
    return { ok: true };
  }

  override async watched(itemId: number, played: boolean) {
    await this.request<{ ok: boolean }>(`/api/watch/${localId(itemId)}/played`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ played }),
    });
    return { ok: true };
  }

  override async setEpisodesWatched(ids: readonly number[], played: boolean) {
    for (const id of ids) await this.watched(id, played);
  }

  override async clearWatch(itemId: number) {
    await this.request<{ ok: boolean }>(`/api/watch/${localId(itemId)}`, {
      method: "DELETE",
    });
    return { ok: true };
  }

  override async setWatchlist(itemId: number, watchlisted: boolean) {
    await this.request<{ ok: boolean }>(
      `/api/items/${localId(itemId)}/flags`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ watchlist: watchlisted }),
      },
    );
    return { ok: true };
  }

  override async watchlist(signal?: AbortSignal) {
    if (signal?.aborted) throw new Error("Request cancelled");
    const payload = await this.request<{ items: ApiItemCard[] }>(
      "/api/items?watchlist=true&limit=60", { signal },
    );
    return payload.items.map((item) => this.card(item));
  }

  override async play(fileId: number): Promise<Playability> {
    const raw = await this.request<ApiPlayability>(
      `/api/play/${localId(fileId)}?native=1`,
    );
    return mapServerPlayability(raw, (item) => this.card(item));
  }

  override stream(fileId: number) {
    return serverMediaUrl(
      this.session,
      `/api/stream/${localId(fileId)}/original`,
    );
  }

  override qualityStream(fileId: number, quality: string, start: number, audioIndex: number) {
    if (!/^\d{3,4}$/.test(quality)) return null;
    const params = new URLSearchParams({ quality });
    if (start > 0) params.set("start", start.toFixed(3));
    if (audioIndex > 0) params.set("audio", String(audioIndex));
    return serverMediaUrl(
      this.session,
      `/api/stream/${localId(fileId)}/transcode?${params.toString()}`,
    );
  }

  override streamHeaders(_fileId: number) {
    return this.auth();
  }

  override async subtitle(
    fileId: number,
    uri: string,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      return await serverText(
        this.session,
        `/api/subtitles/${localId(fileId)}/${encodeURIComponent(uri)}`,
        { signal },
      );
    } catch (error) {
      if (error instanceof ServerUnauthorizedError) this.onUnauthorized();
      throw error;
    }
  }

  override titlesByPerson() {
    return new Map<string, ItemCard[]>();
  }

  override titlesByTmdb() {
    return this.tmdb;
  }

  override collections() {
    return [];
  }

  override counts() {
    return this.countsCache;
  }

  /** Refresh the totals that the merged library tabs display. */
  async refreshCounts(signal?: AbortSignal) {
    const [movies, series] = await Promise.all([
      this.request<{ total: number }>("/api/items?kind=movie&limit=1", { signal }),
      this.request<{ total: number }>("/api/items?kind=series&limit=1", { signal }),
    ]);
    this.countsCache = {
      movie: Number(movies.total) || 0,
      series: Number(series.total) || 0,
    };
    return this.countsCache;
  }

  override collectionItems(_id: number) {
    return [];
  }

  override episodes(id: number) {
    const itemId = localId(id);
    for (const entry of this.details.values()) {
      if (entry.serverItemId === itemId) return entry.detail.episodes ?? [];
    }
    return [];
  }

  override report(_filter: "all" | "review" | "files") {
    return [];
  }

  override titleFile(_id: number) {
    return undefined;
  }

  override libraryStatus() {
    return { fileCount: 0, reviewCount: 0, markerCount: 0 };
  }

  override fileVersion(fileId: number) {
    return `${this.session.serverId}:${localId(fileId)}`;
  }

  override async identify(_id: number, _identity: TitleIdentity) {
    throw new Error("Matches are managed on the Flux Server.");
  }

  override async removeTitle(_id: number) {
    throw new Error("Server titles are managed on the Flux Server.");
  }
}
