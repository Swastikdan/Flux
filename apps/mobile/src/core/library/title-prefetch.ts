import { Image } from "expo-image";
import { audienceVersion } from "@/core/content/audience";
import type { LocalCatalog,ItemCard,TitleDetail } from "@/core/library/catalog-api";
import { resourceKey } from "@/core/resources/resource-key";

/**
 * The card the user tapped, kept only long enough to paint its hero on the
 * first frame. Details itself still comes from the catalog cache below.
 */
const previews = new Map<string, ItemCard>();
const PREVIEW_LIMIT = 48;

export function rememberTitlePreview(item: ItemCard) {
    const id = String(item.publicId);
    previews.delete(id);
    previews.set(id, item);
    if (previews.size > PREVIEW_LIMIT)
        previews.delete(previews.keys().next().value!);
    // Give the tapped hero a head start outside the background image queue.
    const artwork = item.backdrop || item.poster;
    if (artwork)
        void Image.prefetch(artwork, { cachePolicy: "memory-disk" }).catch(() => {});
    if (item.logo)
        void Image.prefetch(item.logo, { cachePolicy: "memory-disk" }).catch(() => {});
}

export function peekTitlePreview(id: string | number) {
    return previews.get(String(id)) ?? null;
}

/**
 * Local details are cheap once the library index is warm, but they still walk
 * the record store. Warm the cards the user is scrolling past so opening one
 * renders real content immediately, and keep the last opened pages warm.
 */
const details = new Map<string, TitleDetail>();
type DetailCatalog = Pick<LocalCatalog, "detail">;
type DetailJob = { api: DetailCatalog; id: string; key: string; signal?: AbortSignal };
const queue: DetailJob[] = [];
const DETAIL_LIMIT = 64;
const QUEUE_LIMIT = 8;
let scheduled = false;
let generation = 0;

function detailKey(api: DetailCatalog, id: string | number) {
    return resourceKey("prefetch-title", [api, audienceVersion(), String(id)]);
}

function remember(key: string, detail: TitleDetail) {
    details.delete(key);
    details.set(key, detail);
    if (details.size > DETAIL_LIMIT) details.delete(details.keys().next().value!);
}

export function peekLocalDetail(api: DetailCatalog, id: string | number) {
    return details.get(detailKey(api, id)) ?? null;
}

/** Keep a detail page opened without a prefetch warm for the next visit. */
export function rememberLocalDetail(api: DetailCatalog, id: string | number, detail: TitleDetail) {
    remember(detailKey(api, id), detail);
}

export function clearLocalDetailCache() {
    details.clear();
    inflight.clear();
    queue.length = 0;
    generation += 1;
}

/** Reads started ahead of the title page, so the page can join them. */
const inflight = new Map<string, Promise<TitleDetail>>();

function request({ api, id, key }: DetailJob) {
    let read = inflight.get(key);
    if (read) return read;
    const requestGeneration = generation;
    read = api.detail(id).then((detail) => {
        if (requestGeneration === generation) remember(key, detail);
        return detail;
    });
    inflight.set(key, read);
    void read
        .catch(() => {})
        .finally(() => {
            if (inflight.get(key) === read) inflight.delete(key);
        });
    return read;
}

/** A read the title page can wait on instead of starting its own. */
export function pendingLocalDetail(api: DetailCatalog, id: string | number) {
    return inflight.get(detailKey(api, id)) ?? null;
}

/**
 * The user's finger is on a card: read its detail now instead of waiting for
 * an idle window, so the page usually has it before the tap even completes.
 */
export function prefetchLocalDetailNow(
    api: DetailCatalog,
    raw: string | number,
) {
    const id = String(raw);
    const key = detailKey(api, id);
    if (details.has(key)) return;
    const queued = queue.findIndex((job) => job.key === key);
    if (queued >= 0) queue.splice(queued, 1);
    void request({ api, id, key }).catch(() => {});
}

function drain() {
    let next = queue.shift();
    while (next?.signal?.aborted) next = queue.shift();
    if (!next) {
      scheduled = false;
      return;
    }
    void request(next)
        .catch(() => {})
        .finally(() => {
            scheduled = false;
            if (queue.length) schedule();
        });
}

function schedule() {
    if (scheduled) return;
    scheduled = true;
    if (typeof requestIdleCallback === "function") {
        requestIdleCallback(drain, { timeout: 900 });
    } else {
        setTimeout(drain, 0);
    }
}

/**
 * Queue a background detail read for cards entering the viewport. One read per
 * idle window keeps scrolling smooth even when a whole grid mounts at once.
 */
export function prefetchLocalDetails(
    api: DetailCatalog,
    ids: (string | number)[],
    signal?: AbortSignal,
) {
    if (signal?.aborted) return;
    for (const raw of ids.slice(0, QUEUE_LIMIT)) {
        const id = String(raw);
        const key = detailKey(api, id);
        if (details.has(key) || inflight.has(key)) continue;
        const index = queue.findIndex((job) => job.key === key);
        if (index >= 0) queue.splice(index, 1);
        queue.push({ api, id, key, signal });
        if (queue.length > QUEUE_LIMIT) queue.shift();
    }
    if (queue.length) schedule();
}
