/** Flat rows for the search results list: section headers, hits and a loading placeholder. */

import type { ItemCard } from "@/core/library/catalog-api";

export type ResultRow =
  | { kind: "header"; key: string; title: string }
  | { kind: "result"; key: string; item: ItemCard }
  | { kind: "pending"; key: string };

/** Titles, then the pending placeholder (online results land there), then episodes. */
export function buildResultRows(
  titles: ItemCard[],
  episodes: ItemCard[],
  pending: boolean,
): ResultRow[] {
  const rows: ResultRow[] = [];
  const append = (title: string, items: ItemCard[]) => {
    if (!items.length) return;
    rows.push({ kind: "header", key: `header-${title}`, title });
    for (const item of items) {
      rows.push({ kind: "result", key: `result-${title}-${item.publicId}`, item });
    }
  };
  append("Movies & Shows", titles);
  // Online results merge into the title section, so their skeleton belongs
  // there too — above episodes, exactly where the cards will appear.
  if (pending) rows.push({ kind: "pending", key: "pending" });
  append("Episodes", episodes);
  return rows;
}
