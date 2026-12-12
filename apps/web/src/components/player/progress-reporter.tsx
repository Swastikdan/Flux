/// Watch-progress reporting for the browser player.
import { useEffect, useRef } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import { api, type Playability } from "@/client";

/**
 * Periodically reports watch position to server every 10s and on pause/close (PRD 5.8).
 *
 * The media element is resolved at report time, never captured: live remux and
 * transcode streams restart as an FFmpeg conversion and the recovery path can
 * remount the media element. A snapshot ref then would keep reporting the
 * frozen position of a detached element while the new one plays on, so watch
 * progress (and the Continue Watching bar) would only advance on a hard reload.
 *
 * Reports on leave play it safe the other way round: they never sample the
 * element again, because navigation out of the player tears the element down
 * while sibling mounts briefly connect elements that report their initial
 * resume position — sampling then could roll the watched position backward.
 * Only the last validated live read is replayed instead.
 */
export function ProgressReporter({
  bridge,
}: {
  bridge: {
    play: Playability | undefined;
    fileId: number;
    queryClient: ReturnType<typeof useQueryClient>;
    duration: number | null | undefined;
    videoRef: React.RefObject<HTMLVideoElement | null>;
  };
}) {
  const itemId = bridge.play?.itemId ?? null;
  const parentItemId = bridge.play?.parentItemId ?? null;
  // The observer below must not rebuild when streamStart or knownDuration
  // change (every seek restart does), so it re-reads the latest inputs through
  // this ref instead of their values from an old render.
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  useEffect(() => {
    if (!itemId) return;

    const mediaEl = (): HTMLMediaElement | null =>
      bridgeRef.current.videoRef.current ??
      (document.querySelector("video") as HTMLMediaElement | null);

    // The freshest position seen from an element that was genuinely connected
    // and playing (or just paused by the viewer). Navigation out of the player
    // unmounts the media element while sibling mounts churn: a freshly mounted
    // element reports its initial resume position (e.g. the stream's start
    // offset) and must never overwrite what live playback already reached. So
    // fresh element reads only update this during real playback; the leave
    // report never samples the element at cleanup time.
    let lastLivePos: number | null = null;

    const post = (position: number, played: boolean, paused = false) => {
      const duration = bridgeRef.current.duration ?? (mediaEl()?.duration || null);
      void api
        .progress(itemId, position, duration, played, paused)
        .then((result) => {
          if (result.stop) {
            mediaEl()?.pause();
            window.dispatchEvent(new CustomEvent("flux:playback-stopped"));
          }
          bridge.queryClient.invalidateQueries({ queryKey: ["home"] });
          bridge.queryClient.invalidateQueries({ queryKey: ["items"] });
          bridge.queryClient.invalidateQueries({ queryKey: ["title"] });
        })
        .catch(() => {});
    };

    // Resolves the live element and remembers its position. Returns null when
    // a trustworthy read is not possible right now.
    const liveRead = (): number | null => {
      const el = mediaEl();
      if (!el || !el.isConnected) return null;
      const position = el.currentTime;
      if (!(position > 0)) return null;
      lastLivePos = position;
      return position;
    };

    const report = (played: boolean, paused = false) => {
      // Prefer the element when it is resolvable; fall back to the last live
      // read during element churn so a remount's artefact cannot regress it.
      const position = liveRead() ?? lastLivePos;
      if (position == null || !(position > 5)) return;
      post(position, played, paused);
    };

    const interval = setInterval(() => {
      const el = mediaEl();
      if (!el || !el.isConnected || el.paused) return;
      report(false);
    }, 10_000);

    // Pause events do not bubble, but capture-phase listeners on the document
    // still see them for every media element, including remounted ones.
    const onPause = () => {
      const el = mediaEl();
      if (!el) return;
      const dur = bridgeRef.current.duration ?? (el.duration || null);
      report(Boolean(dur) && el.currentTime > dur! * 0.9, true);
    };

    const leave = () => {
      const reached = lastLivePos;
      if (reached != null && reached > 5) {
        const dur = bridgeRef.current.duration ?? (mediaEl()?.duration || null);
        post(reached, Boolean(dur) && reached > dur! * 0.9);
      }
      // The screens the viewer can return to must show the fresh position:
      // only active observers are refetched by invalidation, and home / the
      // library / the title page may all be inactive at this moment.
      bridge.queryClient.invalidateQueries({ queryKey: ["home"] });
      bridge.queryClient.invalidateQueries({ queryKey: ["items"] });
      bridge.queryClient.invalidateQueries({ queryKey: ["title"] });
    };

    document.addEventListener("pause", onPause, true);
    window.addEventListener("pagehide", leave);

    return () => {
      clearInterval(interval);
      document.removeEventListener("pause", onPause, true);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [itemId, parentItemId, bridge.queryClient, bridge.videoRef]);

  return null;
}
