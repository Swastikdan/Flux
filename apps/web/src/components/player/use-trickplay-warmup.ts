/// Warms the current file's trickplay sprite sheets for the scrubber preview.
import { useEffect } from "react";
import type { Playability } from "@/client";
import { isPrefetchActive, prefetchAssets, prefetchTrickplayTrack } from "@/lib/asset-prefetch";

import type { TimeSliderThumbnails } from "@/components/videojs/ui/time-slider";

/** One scrub-preview frame per trickplay cell, cut from the server's sprite sheets. */
export function trickplayThumbnails(
  trickplay: Playability["trickplay"],
): TimeSliderThumbnails | undefined {
  const sprites = trickplay?.sprites;
  if (!trickplay?.ready || !sprites?.length || !(trickplay.interval > 0)) return undefined;
  const columns = trickplay.columns ?? 10;
  const perSheet = trickplay.framesPerSheet ?? columns * (trickplay.rows ?? 10);
  const count = Math.min(trickplay.frameCount ?? Infinity, sprites.length * perSheet);
  const { interval, width, height } = trickplay;
  return Array.from({ length: count }, (_, index) => {
    const cell = index % perSheet;
    return {
      url: sprites[Math.floor(index / perSheet)]!,
      startTime: index * interval,
      endTime: (index + 1) * interval,
      width,
      height,
      coords: { x: (cell % columns) * width, y: Math.floor(cell / columns) * height },
    };
  });
}

export function useTrickplayWarmup(trickplay: Playability["trickplay"]) {
  // Warm this file's trickplay sheets. When managed prefetch is active the
  // service worker serves the scrubber from that cache, so the sheets are not
  // loaded twice; otherwise the browser's own image cache does the same job.
  useEffect(() => {
    const sprites = trickplay?.sprites;
    if (sprites && sprites.length > 0) {
      if (isPrefetchActive()) {
        prefetchAssets(sprites);
        return;
      }
      const images = sprites.map((url) => {
        const img = new Image();
        img.src = url;
        return img;
      });
      return () => {
        for (const img of images) img.src = "";
      };
    }
    // Only sprite URLs already enumerated in play data are known; otherwise a
    // ready track may still expose sheet URLs in its cues.
    if (trickplay?.ready && trickplay.trackUrl) prefetchTrickplayTrack(trickplay.trackUrl);
  }, [trickplay?.sprites, trickplay?.ready, trickplay?.trackUrl]);
}
