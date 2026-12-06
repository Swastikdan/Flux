import { Image } from "expo-image";
import type { LocalCatalog,ItemCard,TitleDetail } from "@/core/library/catalog-api";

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
const detailOrder: string[] = [];
const pending = new Set<string>();
const queue: string[] = [];
const DETAIL_LIMIT = 64;
let scheduled = false;
let generation = 0;

function remember(id: string, detail: TitleDetail) {
    if (details.has(id)) return;
    details.set(id, detail);
    detailOrder.push(id);
    if (detailOrder.length > DETAIL_LIMIT) {
        const stale = detailOrder.shift();
        if (stale) details.delete(stale);
    }
}

export function peekLocalDetail(id: string | number) {
    return details.get(String(id)) ?? null;
}

/** Keep a detail page opened without a prefetch warm for the next visit. */
export function rememberLocalDetail(id: string | number, detail: TitleDetail) {
    const key = String(id);
    details.delete(key);
    const index = detailOrder.indexOf(key);
    if (index >= 0) detailOrder.splice(index, 1);
    remember(key, detail);
}

export function clearLocalDetailCache() {
    details.clear();
    detailOrder.length = 0;
    pending.clear();
    inflight.clear();
    queue.length = 0;
    generation += 1;
}

/** Reads started ahead of the title page, so the page can join them. */
const inflight = new Map<string, Promise<TitleDetail>>();

function request(api: Pick<LocalCatalog, "detail">, id: string) {
    let read = inflight.get(id);
    if (read) return read;
    const requestGeneration = generation;
    read = api.detail(id).then((detail) => {
        if (requestGeneration === generation) remember(id, detail);
        return detail;
    });
    inflight.set(id, read);
    void read
        .catch(() => {})
        .finally(() => {
            if (inflight.get(id) === read) inflight.delete(id);
            pending.delete(id);
        });
    return read;
}

/** A read the title page can wait on instead of starting its own. */
export function pendingLocalDetail(id: string | number) {
    return inflight.get(String(id)) ?? null;
}

/**
 * The user's finger is on a card: read its detail now instead of waiting for
 * an idle window, so the page usually has it before the tap even completes.
 */
export function prefetchLocalDetailNow(
    api: Pick<LocalCatalog, "detail">,
    raw: string | number,
) {
    const id = String(raw);
    if (details.has(id)) return;
    const queued = queue.indexOf(id);
    if (queued >= 0) queue.splice(queued, 1);
    pending.add(id);
    void request(api, id).catch(() => {});
}

function drain(api: Pick<LocalCatalog, "detail">) {
    const id = queue.shift();
    if (!id) {
        scheduled = false;
        return;
    }
    void request(api, id)
        .catch(() => {})
        .finally(() => {
            scheduled = false;
            if (queue.length) schedule(api);
        });
}

function schedule(api: Pick<LocalCatalog, "detail">) {
    if (scheduled) return;
    scheduled = true;
    const run = () => drain(api);
    if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 900 });
    } else {
        setTimeout(run, 0);
    }
}

/**
 * Queue a background detail read for cards entering the viewport. One read per
 * idle window keeps scrolling smooth even when a whole grid mounts at once.
 */
export function prefetchLocalDetails(
    api: Pick<LocalCatalog, "detail">,
    ids: (string | number)[],
) {
    for (const raw of ids) {
        const id = String(raw);
        if (details.has(id) || pending.has(id)) continue;
        pending.add(id);
        queue.push(id);
    }
    if (queue.length) schedule(api);
}
