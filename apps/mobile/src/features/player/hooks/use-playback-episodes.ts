/**
 * The episodes of the playing show, sorted by season and episode. Uses the
 * manifest's list when present, otherwise loads the parent title's detail.
 */
import { useEffect, useMemo, useState } from "react";
import type { ItemCard, LocalCatalog, Playability } from "@/core/library/catalog-api";

export function usePlaybackEpisodes(api: LocalCatalog, manifest: Playability) {
  const [episodesList, setEpisodesList] = useState<ItemCard[]>(
    manifest.episodes || [],
  );
  useEffect(() => {
    if (manifest.episodes?.length) {
      return;
    }
    const parentId = manifest.parentPublicId || manifest.parentItemId;
    if (parentId) {
      let live = true;
      api
        .detail(parentId)
        .then((detail) => {
          if (live && detail?.episodes?.length) {
            setEpisodesList(detail.episodes);
          }
        })
        .catch(() => {});
      return () => {
        live = false;
      };
    }
  }, [api, manifest.episodes, manifest.parentPublicId, manifest.parentItemId]);
  return useMemo(() => {
    return [...(manifest.episodes?.length ? manifest.episodes : episodesList)].sort((a, b) => {
      const sDiff = (a.seasonNumber ?? 1) - (b.seasonNumber ?? 1);
      if (sDiff !== 0) return sDiff;
      return (a.episodeNumber ?? 1) - (b.episodeNumber ?? 1);
    });
  }, [episodesList, manifest.episodes]);
}
