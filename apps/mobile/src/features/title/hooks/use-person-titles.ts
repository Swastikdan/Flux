/**
 * Library titles per cast member, for the person sheet on a title page.
 * The person index scans the library, so it is built after the page has
 * settled instead of during the navigation render; a lookup before then
 * builds it on demand.
 */
import React, { useRef } from "react";
import type { ItemCard, LocalCatalog, TitleDetail } from "@/core/library/catalog-api";

export function usePersonTitles(api: LocalCatalog, cast: TitleDetail["cast"] | undefined) {
  const personIndex = useRef<{
    api: LocalCatalog;
    cast: NonNullable<TitleDetail["cast"]>;
    map: Map<string, ItemCard[]>;
  } | null>(null);
  React.useEffect(() => {
    if (!cast?.length) return;
    const timer = setTimeout(() => {
      if (
        personIndex.current?.api === api &&
        personIndex.current.cast === cast
      )
        return;
      personIndex.current = { api, cast, map: api.titlesByPerson() };
    }, 400);
    return () => clearTimeout(timer);
  }, [api, cast]);
  return (name: string) => {
    if (!cast?.length) return [];
    if (
      personIndex.current?.api !== api ||
      personIndex.current.cast !== cast
    ) {
      personIndex.current = { api, cast, map: api.titlesByPerson() };
    }
    return personIndex.current.map.get(name) ?? [];
  };
}
