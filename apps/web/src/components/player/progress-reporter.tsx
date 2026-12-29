/// Watch-progress reporting for the browser player.
import { useLayoutEffect, useRef } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import { api, type Playability } from "@/client";
import { getApiBase } from "@/server-config";

/**
 * Periodically reports watch position to server every 10s and on pause/close (PRD 5.8).
 *
 * Each effect run owns a single `(itemId, fileId)` session so an episode switch
 * or delayed response can never read another episode's duration or pause the
 * newly opened media element.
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
  const fileId = bridge.fileId;
  const durationRef = useRef(bridge.duration);
  useLayoutEffect(() => {
    durationRef.current = bridge.duration;
  }, [bridge.duration]);
  const videoRef = bridge.videoRef;
  const queryClient = bridge.queryClient;

  useLayoutEffect(() => {
    if (!itemId) return;

    let active = true;
    let leaveReported = false;
    // Freshest validated sample captured for THIS session only (position + duration together).
    let lastLive: { position: number; duration: number | null } | null = null;

    const currentEl = (): HTMLVideoElement | null => videoRef.current;

    const resolveDuration = (el: HTMLMediaElement | null): number | null => {
      const known = durationRef.current;
      if (known != null && Number.isFinite(known) && known > 0) return known;
      const elDur = el?.duration;
      return elDur != null && Number.isFinite(elDur) && elDur > 0 ? elDur : null;
    };

    const invalidate = () => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["title"] });
    };

    const post = (
      position: number,
      duration: number | null,
      played: boolean,
      paused = false,
      keepalive = false,
    ) => {
      const origin = currentEl();
      const req = keepalive
        ? fetch(`${getApiBase()}/api/progress`, {
            method: "POST",
            credentials: "include",
            keepalive: true,
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              itemId,
              position,
              duration: duration ?? undefined,
              played,
              paused,
            }),
          })
            .then((res) => (res.ok ? (res.json() as Promise<{ stop?: boolean }>) : null))
            .catch(() => null)
        : api.progress(itemId, position, duration, played, paused).catch(() => null);

      void req.then((result) => {
        if (!result) return;
        if (result.stop && active && !leaveReported && origin && currentEl() === origin) {
          origin.pause();
          window.dispatchEvent(new CustomEvent("flux:playback-stopped"));
        }
        invalidate();
      });
    };

    const liveRead = (): { position: number; duration: number | null } | null => {
      const el = currentEl();
      if (!el || !el.isConnected) return null;
      const position = el.currentTime;
      if (!(position > 0) || !Number.isFinite(position)) return null;
      const sample = { position, duration: resolveDuration(el) };
      lastLive = sample;
      return sample;
    };

    const report = (played: boolean, paused = false) => {
      const sample = liveRead() ?? lastLive;
      if (!sample || !(sample.position > 5)) return;
      post(sample.position, sample.duration, played, paused);
    };

    const interval = setInterval(() => {
      const el = currentEl();
      if (leaveReported || !el || !el.isConnected || el.paused) return;
      report(false);
    }, 10_000);

    // Pause events do not bubble; capture on document but ignore unrelated elements.
    const onPause = (event: Event) => {
      const el = currentEl();
      if (leaveReported || !el || event.target !== el) return;
      const sample = liveRead() ?? lastLive;
      if (!sample || !(sample.position > 5)) return;
      const played = sample.duration != null && sample.position > sample.duration * 0.9;
      post(sample.position, sample.duration, played, true);
    };

    const leave = (keepalive: boolean) => {
      if (leaveReported) return;
      leaveReported = true;
      const sample = lastLive;
      if (sample && sample.position > 5) {
        const played = sample.duration != null && sample.position > sample.duration * 0.9;
        post(sample.position, sample.duration, played, false, keepalive);
      }
      invalidate();
    };

    const onTimeUpdate = (event: Event) => {
      if (!leaveReported && event.target === currentEl()) liveRead();
    };
    const onPageHide = () => {
      if (!leaveReported) liveRead();
      leave(true);
    };
    const onPageShow = () => {
      leaveReported = false;
    };

    document.addEventListener("timeupdate", onTimeUpdate, true);
    document.addEventListener("pause", onPause, true);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener("timeupdate", onTimeUpdate, true);
      document.removeEventListener("pause", onPause, true);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      leave(true);
    };
  }, [itemId, parentItemId, fileId, queryClient, videoRef]);

  return null;
}
