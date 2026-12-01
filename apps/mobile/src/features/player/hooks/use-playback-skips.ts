import { useEffect, useMemo, useRef } from "react";
import { localSegments } from "@flux/local-library/library";
import type { LocalCatalog, SkipSegments } from "@/core/library/catalog-api";
import { useResource } from "@/core/resources/use-resource";

/** External media has no file entry in the catalog for skip marker lookup. */
export function usePlaybackSkipResource(api: LocalCatalog, fileId: number, externalSource?: string) {
  return useResource(
    () => externalSource ? Promise.resolve(null) : api.skips(fileId),
    [api, fileId, externalSource],
  ).value;
}

/** Supplies the visible marker and automatically seeks past each marker once per file. */
export function usePlaybackSkips({
  fileId,
  skips,
  duration,
  position,
  autoSkip,
  canSkip,
  seek,
}: {
  fileId: number;
  skips: SkipSegments | null;
  duration: number;
  position: number;
  autoSkip: boolean;
  canSkip: boolean;
  seek: (seconds: number) => void;
}) {
  const autoSkipEnd = useRef(-1);
  const validatedSkips = useMemo(
    () => localSegments(skips ?? { intro: null, recap: null, outro: null }, duration || null),
    [skips, duration],
  );
  const activeSkip = Object.entries(validatedSkips).find(
    ([, segment]) => segment && position >= segment.start && position < segment.end,
  );
  const activeEnd = activeSkip?.[1]?.end;

  useEffect(() => { autoSkipEnd.current = -1; }, [fileId]);
  useEffect(() => {
    if (!canSkip || !autoSkip || activeEnd == null || activeEnd === autoSkipEnd.current) return;
    autoSkipEnd.current = activeEnd;
    seek(activeEnd);
  }, [position, validatedSkips, canSkip, autoSkip, activeEnd, seek]);

  return {
    activeSkip,
    skipLabel: activeSkip?.[0] === "outro" ? "credits" : activeSkip?.[0],
  };
}
