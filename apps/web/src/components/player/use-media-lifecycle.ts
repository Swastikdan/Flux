/// Media element load, error, and stall-recovery handlers for the browser
/// player, including the live MediaSource attachment for conversions.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { PlayPath } from "@flux/api-client";
import { api, type Playability } from "@/client";
import { attachLiveMediaSource, webKitMediaSource } from "@/components/player/live-media-source";
import { diagnosticPlaybackPath } from "@/components/player/watch-helpers";

type SeekTarget = { fileId: number; seconds: number; seq?: number };

/**
 * Returns the `<Video>` load/error handlers. Recovery first remounts the
 * element, then jumps to the nearest buffered point, then restarts the source.
 */
export function useMediaLifecycle({
  videoRef,
  fileId,
  play,
  effectivePath,
  usesLiveConversion,
  streamUrl,
  liveMediaSource,
  restartAt,
  setRestartAt,
  mediaRetryKey,
  setMediaRetryKey,
  setIsBuffering,
  setShowMediaError,
  setPlaybackActive,
  hideBuffering,
  pendingRestartRef,
  restartPlaybackRef,
  recoveryAttemptsRef,
  recoveryTargetRef,
  recoverPlaybackRef,
  autoAdvanceRef,
  playbackStartedRef,
  playbackStartedAtRef,
  playbackPathRef,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  fileId: string;
  play: UseQueryResult<Playability>;
  effectivePath: PlayPath | null;
  usesLiveConversion: boolean;
  streamUrl: string | null;
  liveMediaSource: ReturnType<typeof webKitMediaSource>;
  restartAt: SeekTarget | null;
  setRestartAt: Dispatch<SetStateAction<SeekTarget | null>>;
  mediaRetryKey: number;
  setMediaRetryKey: Dispatch<SetStateAction<number>>;
  setIsBuffering: Dispatch<SetStateAction<boolean>>;
  setShowMediaError: Dispatch<SetStateAction<boolean>>;
  setPlaybackActive: Dispatch<SetStateAction<boolean>>;
  hideBuffering: () => void;
  pendingRestartRef: RefObject<SeekTarget | null>;
  restartPlaybackRef: RefObject<boolean>;
  recoveryAttemptsRef: RefObject<number>;
  recoveryTargetRef: RefObject<number | null>;
  recoverPlaybackRef: RefObject<() => void>;
  autoAdvanceRef: RefObject<boolean>;
  playbackStartedRef: RefObject<boolean>;
  playbackStartedAtRef: RefObject<number>;
  playbackPathRef: RefObject<PlayPath | null>;
}) {
  const settlePendingRestart = useCallback(() => {
    const pending = pendingRestartRef.current;
    const video = videoRef.current;
    if (
      !pending ||
      !video ||
      !restartAt ||
      pending.fileId !== Number(fileId) ||
      restartAt.fileId !== Number(fileId) ||
      (pending.seq ?? -1) !== (restartAt.seq ?? -1)
    )
      return;
    // The reloaded stream's own clock starts at the scrubbed position, so the
    // fake clock can hand over without a jump. `seeked` releases Video.js'
    // scrub hold and resolves the player's pending seek.
    pendingRestartRef.current = null;
    video.dispatchEvent(new Event("timeupdate"));
    video.dispatchEvent(new Event("seeked"));
  }, [fileId, restartAt]);

  // Resume position callback
  const handleLoadedMetadata = useCallback(
    (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const v = e.currentTarget;
      if (
        (restartAt?.fileId === Number(fileId) || mediaRetryKey > 0) &&
        !restartPlaybackRef.current
      )
        v.pause();
      // Seek restarts reload the stream in place, which pauses the element.
      // Resuming here plays only what was playing when the seek was issued.
      if (restartPlaybackRef.current) {
        restartPlaybackRef.current = false;
        void v.play().catch(() => {});
      }
      if (recoveryTargetRef.current != null) {
        const target = recoveryTargetRef.current;
        recoveryTargetRef.current = null;
        v.currentTime = target;
      }
      if (autoAdvanceRef.current) {
        void v
          .play()
          .then(() => {
            autoAdvanceRef.current = false;
          })
          .catch(() => {});
      }
      // Switching audio replaces the source. The new file shares the same
      // timeline, so resume exactly where the previous source was.
      if (!usesLiveConversion && restartAt?.fileId === Number(fileId) && restartAt.seconds > 0) {
        v.currentTime = restartAt.seconds;
      }
      settlePendingRestart();
      const resumePos = play.data?.watch?.position ?? 0;
      if (
        mediaRetryKey === 0 &&
        restartAt?.fileId !== Number(fileId) &&
        resumePos > 15 &&
        !play.data?.watch?.played
      ) {
        if (
          (effectivePath === "direct" || effectivePath === "hls") &&
          Math.abs(v.currentTime - resumePos) > 3
        ) {
          v.currentTime = resumePos;
        }
      }
    },
    [
      effectivePath,
      fileId,
      mediaRetryKey,
      play.data?.watch,
      restartAt,
      settlePendingRestart,
      usesLiveConversion,
    ],
  );

  const handleLoadedData = useCallback(() => {
    recoveryAttemptsRef.current = 0;
    setShowMediaError(false);
    settlePendingRestart();
    if (!playbackStartedRef.current) {
      playbackStartedRef.current = true;
      void api
        .reportPlaybackDiagnostic({
          kind: "startup",
          path: diagnosticPlaybackPath(playbackPathRef.current),
          durationMs: Math.round(performance.now() - playbackStartedAtRef.current),
        })
        .catch(() => {});
    }
    hideBuffering();
  }, [hideBuffering, settlePendingRestart]);

  const recoverPlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    restartPlaybackRef.current = !video.paused;
    if (recoveryAttemptsRef.current === 0) {
      recoveryAttemptsRef.current = 1;
      setIsBuffering(true);
      setMediaRetryKey((key) => key + 1);
      return;
    }
    if (recoveryAttemptsRef.current >= 2) {
      setIsBuffering(false);
      return;
    }
    recoveryAttemptsRef.current = 2;

    const currentTime =
      Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")?.get?.call(
        video,
      ) ?? 0;
    let nearest: number | null = null;
    let distance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < video.buffered.length; i++) {
      for (const point of [video.buffered.start(i), video.buffered.end(i)]) {
        const nextDistance = Math.abs(point - currentTime);
        if (nextDistance < distance) {
          nearest = point;
          distance = nextDistance;
        }
      }
    }
    if (nearest != null) {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLMediaElement.prototype,
        "currentTime",
      )?.set;
      try {
        setter?.call(video, nearest);
        recoveryAttemptsRef.current = 0;
        setIsBuffering(false);
        return;
      } catch {
        /* Try a new source below. */
      }
    }
    if (effectivePath === "remux" || effectivePath === "transcode") {
      const nextSeq = (pendingRestartRef.current?.seq ?? restartAt?.seq ?? 0) + 1;
      const next = { fileId: Number(fileId), seconds: video.currentTime, seq: nextSeq };
      pendingRestartRef.current = next;
      setRestartAt(next);
      setMediaRetryKey((key) => key + 1);
      return;
    }
    recoveryTargetRef.current = video.currentTime;
    setIsBuffering(true);
    setMediaRetryKey((key) => key + 1);
  }, [effectivePath, fileId, restartAt?.seq]);

  useEffect(() => {
    recoverPlaybackRef.current = recoverPlayback;
  }, [recoverPlayback]);

  const handleMediaError = useCallback(() => {
    setPlaybackActive(false);
    if (recoveryAttemptsRef.current > 0) {
      void api
        .reportPlaybackDiagnostic({
          kind: "error",
          path: diagnosticPlaybackPath(playbackPathRef.current),
          mediaErrorCode: videoRef.current?.error?.code ?? undefined,
        })
        .catch(() => {});
    }
    // The first error is normally a transient source failure that the recovery
    // path remounts away from. Showing Video.js's dialog during that recovery
    // produced a one-second "Playback unavailable" flash, so only surface it
    // after recovery has genuinely run out of attempts.
    setShowMediaError(recoveryAttemptsRef.current >= 2);
    recoverPlayback();
  }, [recoverPlayback]);

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl || !liveMediaSource) return;
    return attachLiveMediaSource(video, streamUrl, liveMediaSource, handleMediaError);
  }, [streamUrl, liveMediaSource, mediaRetryKey, handleMediaError]);

  return { handleLoadedMetadata, handleLoadedData, handleMediaError };
}
