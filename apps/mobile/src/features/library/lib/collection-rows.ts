/** Rows of the Library "Collections" tab: automatic TMDB groups and custom collections. */

import type { ItemCard } from "@/core/library/catalog-api";

export type CollectionRow =
  | {
      key: string;
      kind: "automatic";
      id: number;
      name: string;
      count: number;
      poster: string | null;
      items: ItemCard[];
    }
  | {
      key: string;
      kind: "custom";
      id: string;
      name: string;
      count: number;
      poster: string | null;
      titleIds: string[];
    };
