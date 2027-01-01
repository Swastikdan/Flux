/// Fake media clock for live remux/transcode streams, which restart FFmpeg at
/// the seek point instead of being natively seekable, plus the slider drag
/// handlers that defer the restart until release. Returns those handlers.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { PlayPath } from "@flux/api-client";

type SeekTarget = { fileId: number; seconds: number; seq?: number; exact?: boolean };

/// The server keeps video it already converted, with a place to join every two
/// seconds. Starting on one reuses that video instead of converting it again.
export const sharedStart = (seconds: number) => Math.floor(seconds / 2) * 2;

export function useLiveConversionClock({
  videoRef,
  fileId,
  effectivePath,
  usesLiveConversion,
  streamUrl,
  streamStart,
  duration,
  mediaRetryKey,
  restartAt,
  setRestartAt,
  setMediaRetryKey,
  pendingRestartRef,
  restartDebounceRef,
  restartPlaybackRef,
  scrubbingConversionRef,
  exactSeekRef,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  fileId: string;
  effectivePath: PlayPath | null;
  usesLiveConversion: boolean;
  streamUrl: string | null;
  streamStart: number;
  duration: number | undefined;
  mediaRetryKey: number;
  restartAt: SeekTarget | null;
  setRestartAt: Dispatch<SetStateAction<SeekTarget | null>>;
  setMediaRetryKey: Dispatch<SetStateAction<number>>;
  pendingRestartRef: RefObject<SeekTarget | null>;
  restartDebounceRef: RefObject<ReturnType<typeof setTimeout> | null>;
  restartPlaybackRef: RefObject<boolean>;
  scrubbingConversionRef: RefObject<boolean>;
  /// Set while a seek must land on its target, such as the end of an intro.
  exactSeekRef: RefObject<boolean>;
}) {
  const commitLiveSeek = useCallback(
    (target: { fileId: number; seconds: number }) => {
      setRestartAt(target);
      if (target.seconds.toFixed(3) === streamStart.toFixed(3)) {
        setMediaRetryKey((key) => key + 1);
      }
    },
    [streamStart],
  );

  // Live conversions (remux/transcode) stream from a server-side FFmpeg
  // process that the browser cannot seek. While the viewer drags the slider we
  // only remember the target and restart the conversion once, on release.
  // The restart reloads the media element in place (`src` update); the element
  // is only remounted for file switches and retry recovery, which keeps
  // Video.js' stock scrubbing (and the presentation layer) stable mid-seek.
  // Direct and HLS playback are natively seekable, so this is a no-op there
  // and the slider keeps Video.js' stock scrubbing behaviour.
  const handleSeekDragStart = useCallback(() => {
    if (effectivePath !== "remux" && effectivePath !== "transcode") return;
    scrubbingConversionRef.current = true;
    // pauseOnDrag is off, so `paused` here reflects how the viewer reached the
    // slider. The reload after release must not end up playing when they were
    // paused (or staying paused when they were playing).
    if (videoRef.current) restartPlaybackRef.current = !videoRef.current.paused;
    // A click may already have queued a restart; hold it until release.
    if (restartDebounceRef.current) {
      clearTimeout(restartDebounceRef.current);
      restartDebounceRef.current = null;
    }
  }, [effectivePath]);

  const handleSeekDragEnd = useCallback(() => {
    if (!scrubbingConversionRef.current) return;
    scrubbingConversionRef.current = false;
    const next = pendingRestartRef.current;
    if (!next || next.fileId !== Number(fileId)) return;
    if (restartDebounceRef.current) {
      clearTimeout(restartDebounceRef.current);
      restartDebounceRef.current = null;
    }
    if (effectivePath === "transcode" && !next.exact) next.seconds = sharedStart(next.seconds);
    commitLiveSeek(next);
  }, [commitLiveSeek, effectivePath, fileId]);

  // A live remux/transcode is a one-shot FFmpeg stream: the browser has no
  // seekable range and only knows the source-relative clock. Map that clock
  // onto the media timeline, and restart the conversion for long jumps. The
  // fake clock keeps reporting the scrubbed target from the moment the seek
  // is issued until the reloaded stream reports its first frame, so the
  // playhead never dips toward 0 or overshoots past the end mid-restart.
  // Direct and HLS playback are natively seekable and are deliberately left
  // untouched so Video.js drives scrubbing itself.
  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || !usesLiveConversion) return;

    const durationDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "duration",
    );
    const currentTimeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "currentTime",
    );
    const seekableDescriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "seekable",
    );
    if (
      !durationDescriptor?.get ||
      !currentTimeDescriptor?.get ||
      !currentTimeDescriptor.set ||
      !seekableDescriptor?.get
    )
      return;

    const pendingTarget = () =>
      pendingRestartRef.current?.fileId === Number(fileId)
        ? pendingRestartRef.current.seconds
        : null;

    let localSeq = pendingRestartRef.current?.seq ?? 0;

    const restart = (target: number, delay: number) => {
      restartPlaybackRef.current = !video.paused;
      const shared = effectivePath === "transcode" && !exactSeekRef.current;
      const seconds = shared ? sharedStart(target) : target;
      const next = { fileId: Number(fileId), seconds, seq: ++localSeq };
      pendingRestartRef.current = next;
      if (restartDebounceRef.current) clearTimeout(restartDebounceRef.current);
      restartDebounceRef.current = setTimeout(() => {
        restartDebounceRef.current = null;
        if (pendingRestartRef.current?.seq === next.seq) commitLiveSeek(next);
      }, delay);
    };

    Object.defineProperties(video, {
      duration: {
        configurable: true,
        get: () => duration ?? durationDescriptor.get!.call(video),
      },
      currentTime: {
        configurable: true,
        get: () => pendingTarget() ?? streamStart + currentTimeDescriptor.get!.call(video),
        set: (sourceTime: number) => {
          if (!Number.isFinite(sourceTime)) return;
          const target = Math.min(
            Math.max(0, sourceTime),
            duration == null ? Infinity : Math.max(0, duration - 0.25),
          );
          // While dragging, only the released position matters. Restarting
          // FFmpeg for every pointer move would stutter, so just remember it.
          if (scrubbingConversionRef.current) {
            pendingRestartRef.current = {
              fileId: Number(fileId),
              seconds: target,
              seq: ++localSeq,
              exact: exactSeekRef.current,
            };
            return;
          }
          // Rapid clicks: keep the newest target and coalesce the restarts.
          if (pendingTarget() != null) {
            restart(target, 140);
            return;
          }
          const relative = target - streamStart;
          const buffered = video.buffered;
          for (let i = 0; i < buffered.length; i++) {
            if (buffered.start(i) <= relative && relative <= buffered.end(i)) {
              currentTimeDescriptor.set!.call(video, relative);
              return;
            }
          }
          restart(target, 140);
        },
      },
      seekable: {
        configurable: true,
        get: () => {
          if (duration == null) return seekableDescriptor.get!.call(video);
          return {
            length: 1,
            start(index: number) {
              if (index !== 0)
                throw new DOMException("Time range index out of bounds", "IndexSizeError");
              return 0;
            },
            end(index: number) {
              if (index !== 0)
                throw new DOMException("Time range index out of bounds", "IndexSizeError");
              return duration;
            },
          } as TimeRanges;
        },
      },
    });

    video.dispatchEvent(new Event("durationchange"));
    video.dispatchEvent(new Event("timeupdate"));
    video.dispatchEvent(new Event("seekablechange"));

    return () => {
      Reflect.deleteProperty(video, "duration");
      Reflect.deleteProperty(video, "currentTime");
      Reflect.deleteProperty(video, "seekable");
    };
  }, [
    commitLiveSeek,
    streamUrl,
    streamStart,
    duration,
    effectivePath,
    usesLiveConversion,
    fileId,
    mediaRetryKey,
  ]);

  // The pending seek target pins the fake source clock until the reloaded
  // stream reports its first frame (handleLoadedData). This timer only covers
  // streams that never get there (fatal encode failures), so the playhead
  // cannot stay frozen forever.
  useEffect(() => {
    if (pendingRestartRef.current?.fileId !== Number(fileId)) return;
    const timer = setTimeout(() => {
      if (pendingRestartRef.current?.fileId === Number(fileId)) pendingRestartRef.current = null;
    }, 20_000);
    return () => clearTimeout(timer);
  }, [restartAt, fileId]);

  return { handleSeekDragStart, handleSeekDragEnd };
}
