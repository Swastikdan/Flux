/// Fullscreen Cinema Player using Video.js 10 and Flux playback engine.
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import type { CSSProperties } from "react";
import { createFileRoute, useParams, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ArrowLeft, SkipForward } from "lucide-react";

import { VideoPlayer, Video, usePlayer } from "@videojs/react/video";
import { selectControls } from "@videojs/core/dom";

import { VideoSkin } from "@/components/videojs/video/skin";
import type { TimeSliderThumbnails } from "@/components/videojs/ui/time-slider";
import { api, type Playability, type SubtitleTrack } from "@/client";
import { probeBrowserCaps, type PlayPath } from "@flux/api-client";
import { queries } from "@/queries";
import { useScreenWakeLock } from "@/lib/use-screen-wake-lock";
import { getPlaybackPreferences, savePlaybackPreferences } from "@/lib/playback-preferences";
import { subtitleTrackLabel } from "@/lib/subtitle-label";
import { segmentAt, skipLabel, type SkipSegmentKind } from "@/lib/skip-segments";
import { isPrefetchActive, prefetchAssets, prefetchTrickplayTrack } from "@/lib/asset-prefetch";
import { NextEpisodeButton } from "@/components/player/next-episode-button";
import { attachLiveMediaSource, webKitMediaSource } from "@/components/player/live-media-source";

const NEXT_SKIP_KEY = "flux:next-episode-skips:v1";
const SEGMENT_SKIP_KEY = "flux:segment-skips:v1";

function readSegmentSkips(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEGMENT_SKIP_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function segmentSkipCount(series: string, kind: "intro" | "recap"): number {
  if (typeof localStorage === "undefined") return 0;
  return readSegmentSkips()[`${series}:${kind}`] ?? 0;
}

function rememberSegmentSkip(series: string, kind: "intro" | "recap" | "outro"): void {
  if (typeof localStorage === "undefined") return;
  const skips = readSegmentSkips();
  const key = `${series}:${kind}`;
  skips[key] = (skips[key] ?? 0) + 1;
  localStorage.setItem(SEGMENT_SKIP_KEY, JSON.stringify(skips));
}

function diagnosticPlaybackPath(path: PlayPath | null): Exclude<PlayPath, "unsupported"> | undefined {
  return path && path !== "unsupported" ? path : undefined;
}

/** One scrub-preview frame per trickplay cell, cut from the server's sprite sheets. */
function trickplayThumbnails(trickplay: Playability["trickplay"]): TimeSliderThumbnails | undefined {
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

function readNextSkips(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(NEXT_SKIP_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function getNextSkipCount(series: string): number {
  if (typeof localStorage === "undefined") return 0;
  return readNextSkips()[series] ?? 0;
}

function rememberNextSkip(series: string): void {
  if (typeof localStorage === "undefined") return;
  const skips = readNextSkips();
  skips[series] = (skips[series] ?? 0) + 1;
  localStorage.setItem(NEXT_SKIP_KEY, JSON.stringify(skips));
}


/** "about 2 min left" for the preparation card; null when unknown. */
function preparationEta(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const rounded = Math.round(seconds);
  if (rounded < 5) return "finishing up";
  if (rounded < 60) return `about ${rounded} sec left`;
  const minutes = Math.round(rounded / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `about ${hours} hr ${remainder} min left` : `about ${hours} hr left`;
}

/** What the server is actually doing, in the owner's words rather than codecs. */
function preparationHeadline(mode: string | null | undefined, status: string): string {
  if (status === "failed") return "Playback preparation failed";
  if (status !== "running" && status !== "queued") return "Playback unavailable";
  if (mode === "remux") return "Repacking for your browser";
  if (mode === "transcode") return "Optimizing for your browser";
  return "Preparing for playback";
}

/** Mirrors the skin's own controls visibility so the custom chrome fades in sync. */
function ControlsVisibility({ onChange }: { onChange: (visible: boolean) => void }) {
  const controls = usePlayer(selectControls);
  const visible = controls?.controlsVisible ?? true;
  useEffect(() => {
    onChange(visible);
  }, [visible, onChange]);
  return null;
}

function BrowserWatchRoute() {
  const { fileId } = useParams({ from: Route.id });
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [showPlaybackStats, setShowPlaybackStats] = useState(false);
  const [playerMenu, setPlayerMenu] = useState<{ x: number; y: number } | null>(null);
  const [playbackStatsTick, setPlaybackStatsTick] = useState(0);
  const [isBuffering, setIsBuffering] = useState(true);
  const [showMediaError, setShowMediaError] = useState(false);
  const [sessionStopped, setSessionStopped] = useState(false);
  const [playbackActive, setPlaybackActive] = useState(false);
  useScreenWakeLock(playbackActive && !sessionStopped);
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallRecoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryAttemptsRef = useRef(0);
  const recoveryTargetRef = useRef<number | null>(null);
  const recoverPlaybackRef = useRef<() => void>(() => {});

  // Synchronously probe browser capabilities so query is enabled immediately on mount (prevents deadlock)
  const [caps] = useState<string>(() => JSON.stringify(probeBrowserCaps()));
  const [knownDuration, setKnownDuration] = useState<number | null>(null);
  const [playbackPreferences] = useState(getPlaybackPreferences);
  useEffect(() => {
    if (!showPlaybackStats) return;
    const timer = window.setInterval(() => setPlaybackStatsTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, [showPlaybackStats]);
  const [restartAt, setRestartAt] = useState<{ fileId: number; seconds: number } | null>(null);
  const [initialPosition, setInitialPosition] = useState<{ fileId: string; seconds: number } | null>(null);
  const [mediaRetryKey, setMediaRetryKey] = useState(0);
  useEffect(() => {
    const onStopped = () => setSessionStopped(true);
    window.addEventListener("flux:playback-stopped", onStopped);
    return () => window.removeEventListener("flux:playback-stopped", onStopped);
  }, [fileId]);
  const restartPlaybackRef = useRef(true);
  const pendingRestartRef = useRef<{ fileId: number; seconds: number } | null>(null);
  const restartDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only live conversions need the seek transaction below; direct and HLS
  // playback use Video.js' own scrubbing untouched.
  const scrubbingConversionRef = useRef(false);
  const playbackStartedAtRef = useRef(performance.now());
  const playbackStartedRef = useRef(false);
  const playbackPathRef = useRef<PlayPath | null>(null);
  const waitingSinceRef = useRef<number | null>(null);
  const autoAdvanceRef = useRef(false);
  const autoAdvanceTriggeredRef = useRef(false);

  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number>(0);
  // -1 means "use the server's default (preferred language) selection".
  // Choosing a language sends it explicitly so the manifest reports that
  // track's readiness and preparation progress.
  const [audioChoice, setAudioChoice] = useState<number>(-1);
  // Server-converted quality. A tier the file cannot use falls back to the
  // original on the server, so the manifest's `selectedQuality` is the truth.
  const [qualityChoice, setQualityChoice] = useState<string>(() => playbackPreferences.quality);
  const [subtitleOffset, setSubtitleOffset] = useState<number>(0);
  // Total shift currently applied to loaded cue times relative to their
  // source-absolute values: the user's Sync Offset plus the live-conversion
  // rebase (see the subtitle cue engine below). Kept so re-applications are
  // incremental diffs over whatever is already loaded.
  const appliedCueOffsetRef = useRef<number>(0);
  // Vertical placement of the caption track, in pixels (positive lifts it up).
  const [subtitlePosition, setSubtitlePosition] = useState<number>(0);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [activeSkipSegment, setActiveSkipSegment] = useState<SkipSegmentKind | null>(null);

  const showBufferingAfterDelay = useCallback(() => {
    if (waitingSinceRef.current == null) waitingSinceRef.current = performance.now();
    if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current);
    bufferingTimerRef.current = setTimeout(() => setIsBuffering(true), 180);
    if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    stallRecoveryTimerRef.current = setTimeout(() => {
      const video = videoRef.current;
      if (video && (!video.paused || video.seeking) && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        recoverPlaybackRef.current();
      }
    }, 12_000);
  }, []);

  const hideBuffering = useCallback(() => {
    if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current);
    if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    bufferingTimerRef.current = null;
    stallRecoveryTimerRef.current = null;
    setIsBuffering(false);
    const waitingSince = waitingSinceRef.current;
    waitingSinceRef.current = null;
    if (waitingSince != null && playbackStartedRef.current) {
      const durationMs = Math.round(performance.now() - waitingSince);
      if (durationMs >= 180) {
        void api.reportPlaybackDiagnostic({
          kind: "rebuffer",
          path: diagnosticPlaybackPath(playbackPathRef.current),
          durationMs,
        }).catch(() => {});
      }
    }
  }, []);

  const hasInitializedAudioRef = useRef(false);
  useEffect(() => {
    playbackStartedAtRef.current = performance.now();
    playbackStartedRef.current = false;
    playbackPathRef.current = null;
    waitingSinceRef.current = null;
    hasInitializedAudioRef.current = false;
    scrubbingConversionRef.current = false;
    restartPlaybackRef.current = true;
    pendingRestartRef.current = null;
    if (restartDebounceRef.current) {
      clearTimeout(restartDebounceRef.current);
      restartDebounceRef.current = null;
    }
    setSelectedAudioIndex(0);
    setAudioChoice(-1);
    setSubtitleOffset(0);
    // The cue engine below re-derives the offset from the new file's stream
    // geometry; fresh media elements carry fresh, source-absolute cues.
    appliedCueOffsetRef.current = 0;
    setRestartAt(null);
    recoveryAttemptsRef.current = 0;
    recoveryTargetRef.current = null;
    setMediaRetryKey(0);
    setShowMediaError(false);
    setPlaybackActive(false);
    setKnownDuration(null);
    setNextDismissed(false);
    setActiveSkipSegment(null);
    autoAdvanceTriggeredRef.current = false;
    return () => {
      if (restartDebounceRef.current) {
        clearTimeout(restartDebounceRef.current);
        restartDebounceRef.current = null;
      }
    };
  }, [fileId]);

  const play = useQuery({ ...queries.play(Number(fileId), caps, audioChoice, qualityChoice), enabled: !!caps,
    // A percentage alone is not enough while a title is being prepared, so the
    // card also shows speed and time left; refresh once a second for that.
    refetchInterval: query => {
      const manifest = query.state.data;
      return manifest?.path === "unsupported" && ["queued", "running"].includes(manifest.optimization?.status ?? "") ? 1000 : false;
    },
  });

  useEffect(() => {
    if (play.data?.duration) setKnownDuration(play.data.duration);
  }, [play.data?.duration]);

  useEffect(() => {
    playbackPathRef.current = play.data?.path ?? null;
  }, [play.data?.path]);

  useEffect(() => {
    if (!hasInitializedAudioRef.current && play.data?.audioTracks && play.data.audioTracks.length > 0) {
      hasInitializedAudioRef.current = true;
      const preferredIdx = play.data.selectedAudioIndex ?? 0;
      const next = Number.isInteger(preferredIdx)
        && preferredIdx >= 0
        && preferredIdx < play.data.audioTracks.length
        ? preferredIdx
        : 0;
      setSelectedAudioIndex(next);
      // Preserve the server's default when switching between audio tracks.
      if (next > 0) setAudioChoice(next);
    }
  }, [play.data?.audioTracks, play.data?.selectedAudioIndex]);

  const tracksQuery = useQuery({ ...queries.subtitles(Number(fileId)), enabled: !!caps });
  const tracks = (tracksQuery.data?.tracks ?? []) as (SubtitleTrack & { isDefault?: boolean })[];

  const skipSegmentsQuery = useQuery({
    queryKey: ["skip-segments", fileId],
    queryFn: () => api.skipSegments(Number(fileId)),
    enabled: !!fileId,
    // The server keeps markers in SQLite, so re-reading is cheap. Keep this
    // short enough that enabling the feature is reflected without a reload.
    staleTime: 5 * 60_000,
  });

  const resumeAt =
    play.data?.watch && !play.data.watch.played && play.data.watch.position > 15
      ? play.data.watch.position
      : 0;

  // A refetched manifest can contain progress from this same session.
  // Pin the initial offset so it cannot restart a running conversion.
  useEffect(() => {
    if (play.data && initialPosition?.fileId !== fileId) {
      setInitialPosition({ fileId, seconds: resumeAt });
    }
  }, [fileId, initialPosition, play.data, resumeAt]);

  const effectivePath = play.data && play.data.path !== "unsupported" ? play.data.path : null;
  const usesLiveConversion = effectivePath === "remux" || effectivePath === "transcode";
  const liveMediaSource = usesLiveConversion ? webKitMediaSource() : undefined;
  const streamStart = !usesLiveConversion ? 0
    : restartAt?.fileId === Number(fileId) ? restartAt.seconds
    : initialPosition?.fileId === fileId ? initialPosition.seconds : resumeAt;
  const streamAudioIndex = play.data?.selectedAudioIndex ?? selectedAudioIndex;
  const streamQuality = play.data?.selectedQuality ?? "original";

  const streamUrl = useMemo(() => {
    if (!effectivePath) return null;
    return api.streamUrl(Number(fileId), effectivePath, streamStart || undefined, streamAudioIndex, streamQuality);
  }, [fileId, effectivePath, streamStart, streamAudioIndex, streamQuality]);

  const commitLiveSeek = useCallback((target: { fileId: number; seconds: number }) => {
    setRestartAt(target);
    if (target.seconds.toFixed(3) === streamStart.toFixed(3)) {
      setMediaRetryKey((key) => key + 1);
    }
  }, [streamStart]);

  useEffect(() => {
    if (!playbackPreferences.autoSubtitles || !streamUrl) return;
    const video = videoRef.current;
    if (!video) return;
    const applyPreferredSubtitle = () => {
      const textTracks = video.textTracks;
      if (!textTracks?.length) return;
      const preferred = playbackPreferences.subtitleLanguage.toLowerCase().split(/[-_]/, 1)[0];
      let selected = -1;
      for (let i = 0; i < textTracks.length; i++) {
        const language = textTracks[i]?.language.toLowerCase().split(/[-_]/, 1)[0];
        if (selected < 0 && language === preferred) selected = i;
      }
      if (selected < 0) {
        const defaultElement = [...video.querySelectorAll<HTMLTrackElement>("track[kind='subtitles'], track[kind='captions']")]
          .find((element) => tracks.some((track) => track.isDefault && (track.title === element.label || track.language === element.srclang)));
        if (defaultElement) selected = Array.from(textTracks).indexOf(defaultElement.track);
      }
      if (selected < 0) return;
      for (let i = 0; i < textTracks.length; i++) {
        if (textTracks[i]?.kind === "subtitles" || textTracks[i]?.kind === "captions") {
          textTracks[i]!.mode = i === selected ? "showing" : "disabled";
        }
      }
    };
    video.addEventListener("loadedmetadata", applyPreferredSubtitle);
    video.addEventListener("loadeddata", applyPreferredSubtitle);
    applyPreferredSubtitle();
    return () => {
      video.removeEventListener("loadedmetadata", applyPreferredSubtitle);
      video.removeEventListener("loadeddata", applyPreferredSubtitle);
    };
  }, [playbackPreferences, streamUrl, tracks]);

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
    commitLiveSeek(next);
  }, [commitLiveSeek, fileId]);

  // Scrub previews come straight from the sprite sheets listed in play data.
  // A metadata <track> was read once at load (often before extraction
  // finished) and never refreshed, so the slider usually had no thumbnails.
  const trickplay = play.data?.trickplay;
  const scrubThumbnails = useMemo(() => trickplayThumbnails(trickplay), [trickplay]);

  const mediaTrackElements = (
    <>
      {tracks.map((t) => (
        <track
          key={t.track}
          label={subtitleTrackLabel(t) || `Track ${t.track}`}
          kind="subtitles"
          src={api.subtitlesUrl(Number(fileId), t.track.endsWith(".vtt") ? t.track : `${t.track}.vtt`)}
          srcLang={t.language ?? undefined}
          default={playbackPreferences.autoSubtitles && t.isDefault}
        />
      ))}
    </>
  );

  // Warm this file's trickplay sheets. When managed prefetch is active the
  // service worker serves the scrubber from that cache, so the sheets are not
  // loaded twice; otherwise the browser's own image cache does the same job.
  useEffect(() => {
    const trickplay = play.data?.trickplay;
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
  }, [play.data?.trickplay?.sprites, play.data?.trickplay?.ready, play.data?.trickplay?.trackUrl]);

  useEffect(() => {
    if (!streamUrl) return;
    setIsBuffering(true);
    return () => {
      if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current);
      if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    };
  }, [streamUrl]);

  const duration = knownDuration ?? play.data?.watch?.duration ?? undefined;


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

    const durationDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "duration");
    const currentTimeDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
    const seekableDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "seekable");
    if (!durationDescriptor?.get || !currentTimeDescriptor?.get || !currentTimeDescriptor.set || !seekableDescriptor?.get) return;

    const pendingTarget = () =>
      pendingRestartRef.current?.fileId === Number(fileId) ? pendingRestartRef.current.seconds : null;

    const restart = (target: number, delay: number) => {
      restartPlaybackRef.current = !video.paused;
      const next = { fileId: Number(fileId), seconds: target };
      pendingRestartRef.current = next;
      if (restartDebounceRef.current) clearTimeout(restartDebounceRef.current);
      restartDebounceRef.current = setTimeout(() => {
        restartDebounceRef.current = null;
        if (pendingRestartRef.current === next) commitLiveSeek(next);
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
          const target = Math.min(Math.max(0, sourceTime), duration == null ? Infinity : Math.max(0, duration - 0.25));
          // While dragging, only the released position matters. Restarting
          // FFmpeg for every pointer move would stutter, so just remember it.
          if (scrubbingConversionRef.current) {
            pendingRestartRef.current = { fileId: Number(fileId), seconds: target };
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
              if (index !== 0) throw new DOMException("Time range index out of bounds", "IndexSizeError");
              return 0;
            },
            end(index: number) {
              if (index !== 0) throw new DOMException("Time range index out of bounds", "IndexSizeError");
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
  }, [commitLiveSeek, streamUrl, streamStart, duration, usesLiveConversion, fileId, mediaRetryKey]);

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

  // Subtitle cue timing. Extracted cues are timed against the source media's
  // own timeline. Direct play and prepared-HLS playback drive the video
  // element on that same timeline (resume is a plain element seek), but a
  // live remux/transcode restarts FFmpeg at the seek point: the element clock
  // resets to 0 there while cues stay source-absolute, so native cue matching
  // fires every cue `streamStart` seconds late — with subtitles off for the
  // first stretch of a resume, turning them on later visibly shows cues
  // "from the beginning". Shift cues into the element's timeline exactly like
  // the fake clock above does: element time + streamStart = source time. The
  // user's Sync Offset nudges cues on top of that.
  const desiredCueOffset = subtitleOffset - (usesLiveConversion ? streamStart : 0);

  // Reconcile every loaded cue list with `desiredCueOffset`. Tracks flagged
  // `__flux_offset_applied` already sit at `appliedCueOffsetRef` and only
  // need the incremental diff; unflagged tracks carry untouched
  // source-absolute cues and jump straight to the current value. Every loaded
  // cue list therefore always sits exactly at the applied value.
  useEffect(() => {
    const video = videoRef.current;
    if (!video?.textTracks) return;

    const diff = desiredCueOffset - appliedCueOffsetRef.current;
    appliedCueOffsetRef.current = desiredCueOffset;

    for (let t = 0; t < video.textTracks.length; t++) {
      const track = video.textTracks[t];
      // Cue shifting applies to subtitle/captions tracks only (preserve
      // metadata tracks like trickplay).
      if ((track.kind !== "subtitles" && track.kind !== "captions") || !track.cues) continue;
      const tracked = track as TextTrack & { __flux_offset_applied?: boolean };
      const fresh = !tracked.__flux_offset_applied;
      if (fresh && track.cues.length === 0) continue; // VTT not parsed yet; the load handler below picks it up
      if (fresh) tracked.__flux_offset_applied = true;
      const shift = fresh ? desiredCueOffset : diff;
      if (Math.abs(shift) < 0.001) continue;
      for (let c = 0; c < track.cues.length; c++) {
        const cue = track.cues[c];
        cue.startTime += shift;
        cue.endTime += shift;
      }
    }
  }, [desiredCueOffset]);

  // Subtitle Synchronization Adjustment Engine (user-facing controls)
  const handleAdjustSubtitleOffset = useCallback((delta: number) => {
    setSubtitleOffset((prev) => Number((prev + delta).toFixed(2)));
  }, []);

  const handleResetSubtitleOffset = useCallback(() => {
    setSubtitleOffset(0);
  }, []);

  const handleAdjustSubtitlePosition = useCallback((delta: number) => {
    setSubtitlePosition((prev) => Math.max(-120, Math.min(240, prev + delta)));
  }, []);

  const handleResetSubtitlePosition = useCallback(() => {
    setSubtitlePosition(0);
  }, []);

  // Catch VTTs that finish parsing after the reconciliation effect above has
  // run (subtitles enabled long after playback started): a track with no cues
  // yet was skipped un-flagged, so when its cues first appear they are still
  // source-absolute and need the full jump to the applied value. The initial
  // sweep covers tracks whose cues arrived before listeners could attach.
  const applyFreshTrackCues = useCallback((element: HTMLTrackElement | null) => {
    const track = element?.track;
    if (!track || (track.kind !== "subtitles" && track.kind !== "captions")) return;
    const tracked = track as TextTrack & { __flux_offset_applied?: boolean };
    if (tracked.__flux_offset_applied || !track.cues || track.cues.length === 0) return;
    tracked.__flux_offset_applied = true;
    const shift = appliedCueOffsetRef.current;
    if (Math.abs(shift) < 0.001) return; // cues already sit at the applied value
    for (let c = 0; c < track.cues.length; c++) {
      const cue = track.cues[c];
      cue.startTime += shift;
      cue.endTime += shift;
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const trackElements = video.querySelectorAll<HTMLTrackElement>("track");
    for (const element of trackElements) applyFreshTrackCues(element);

    const onTrackLoad = (event: Event) => applyFreshTrackCues(event.currentTarget as HTMLTrackElement);
    trackElements.forEach((element) => element.addEventListener("load", onTrackLoad));
    return () => {
      trackElements.forEach((element) => element.removeEventListener("load", onTrackLoad));
    };
    // Depend on the media key/remount and the track list so listeners attach
    // to the current element's <track> nodes after any reload.
  }, [applyFreshTrackCues, tracks, fileId, streamUrl, mediaRetryKey]);

  // Audio track switching handler
  const handleSelectAudioTrack = useCallback((index: number) => {
    if (index === selectedAudioIndex) return;
    const video = videoRef.current;
    const currentPos = video?.currentTime ?? streamStart;
    restartPlaybackRef.current = !video?.paused;
    setSelectedAudioIndex(index);
    setAudioChoice(index);
    setRestartAt({ fileId: Number(fileId), seconds: currentPos });
  }, [fileId, selectedAudioIndex, streamStart]);

  // Quality switching: restart from the current source position, either as a
  // scaled live conversion or back on the original stream.
  const handleSelectQuality = useCallback((quality: string) => {
    if (quality === streamQuality) return;
    const video = videoRef.current;
    const currentPos = video?.currentTime ?? streamStart;
    restartPlaybackRef.current = !video?.paused;
    setQualityChoice(quality);
    savePlaybackPreferences({ quality });
    setRestartAt({ fileId: Number(fileId), seconds: currentPos });
  }, [fileId, streamQuality, streamStart]);

  const settlePendingRestart = useCallback(() => {
    const pending = pendingRestartRef.current;
    const video = videoRef.current;
    if (!pending || !video || pending.fileId !== Number(fileId) || pending !== restartAt) return;
    // The reloaded stream's own clock starts at the scrubbed position, so the
    // fake clock can hand over without a jump. `seeked` releases Video.js'
    // scrub hold and resolves the player's pending seek.
    pendingRestartRef.current = null;
    video.dispatchEvent(new Event("timeupdate"));
    video.dispatchEvent(new Event("seeked"));
  }, [fileId, restartAt]);

  // Resume position callback
  const handleLoadedMetadata = useCallback((e: React.SyntheticEvent<HTMLMediaElement>) => {
    const v = e.currentTarget;
    if ((restartAt?.fileId === Number(fileId) || mediaRetryKey > 0) && !restartPlaybackRef.current) v.pause();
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
      void v.play().then(() => {
        autoAdvanceRef.current = false;
      }).catch(() => {});
    }
    // Switching audio replaces the source. The new file shares the same
    // timeline, so resume exactly where the previous source was.
    if (!usesLiveConversion && restartAt?.fileId === Number(fileId) && restartAt.seconds > 0) {
      v.currentTime = restartAt.seconds;
    }
    settlePendingRestart();
    const resumePos = play.data?.watch?.position ?? 0;
    if (mediaRetryKey === 0 && restartAt?.fileId !== Number(fileId) && resumePos > 15 && !play.data?.watch?.played) {
      if ((effectivePath === "direct" || effectivePath === "hls") && Math.abs(v.currentTime - resumePos) > 3) {
        v.currentTime = resumePos;
      }
    }
  }, [effectivePath, fileId, mediaRetryKey, play.data?.watch, restartAt, settlePendingRestart, usesLiveConversion]);

  const handleLoadedData = useCallback(() => {
    recoveryAttemptsRef.current = 0;
    setShowMediaError(false);
    settlePendingRestart();
    if (!playbackStartedRef.current) {
      playbackStartedRef.current = true;
      void api.reportPlaybackDiagnostic({
        kind: "startup",
        path: diagnosticPlaybackPath(playbackPathRef.current),
        durationMs: Math.round(performance.now() - playbackStartedAtRef.current),
      }).catch(() => {});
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

    const currentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")?.get?.call(video) ?? 0;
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
      const setter = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")?.set;
      try {
        setter?.call(video, nearest);
        recoveryAttemptsRef.current = 0;
        setIsBuffering(false);
        return;
      } catch { /* Try a new source below. */ }
    }
    if (effectivePath === "remux" || effectivePath === "transcode") {
      setRestartAt({ fileId: Number(fileId), seconds: video.currentTime });
      setMediaRetryKey((key) => key + 1);
      return;
    }
    recoveryTargetRef.current = video.currentTime;
    setIsBuffering(true);
    setMediaRetryKey((key) => key + 1);
  }, [effectivePath, fileId]);

  useEffect(() => {
    recoverPlaybackRef.current = recoverPlayback;
  }, [recoverPlayback]);

  const handleMediaError = useCallback(() => {
    setPlaybackActive(false);
    if (recoveryAttemptsRef.current > 0) {
      void api.reportPlaybackDiagnostic({
        kind: "error",
        path: diagnosticPlaybackPath(playbackPathRef.current),
        mediaErrorCode: videoRef.current?.error?.code ?? undefined,
      }).catch(() => {});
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

  const handleEnded = useCallback(() => {
    setPlaybackActive(false);
    const next = play.data?.nextFileId;
    if (!next) return;
    const series = play.data?.next?.title;
    if (series && getNextSkipCount(series) < 3) return;
    autoAdvanceRef.current = true;
    void navigate({ to: "/watch/$fileId", params: { fileId: String(next) }, replace: true, state: (previous) => ({ playerFromTitle: previous.playerFromTitle }) });
  }, [navigate, play.data?.nextFileId, play.data?.next?.title]);

  const playNextEpisode = useCallback(() => {
    const next = play.data?.nextFileId;
    if (!next) return;
    const series = play.data?.next?.title;
    if (series) rememberNextSkip(series);
    // Hide the button while the next episode loads.
    setNextDismissed(true);
    void navigate({ to: "/watch/$fileId", params: { fileId: String(next) }, replace: true, state: (previous) => ({ playerFromTitle: previous.playerFromTitle }) });
  }, [navigate, play.data?.nextFileId, play.data?.next?.title]);

  const handleTimeUpdate = useCallback(() => {
    hideBuffering();
    const video = videoRef.current;
    if (!video) return;
    const markers = skipSegmentsQuery.data;
    const series = play.data?.next?.title ?? play.data?.title ?? "";
    const skipKind = segmentAt(markers, video.currentTime);
    setActiveSkipSegment(skipKind);
    // Intro and recap skips seek within the current episode.
    if (skipKind && skipKind !== "outro" && series && segmentSkipCount(series, skipKind) >= 3) {
      const marker = markers?.[skipKind];
      if (marker) {
        video.currentTime = marker.end;
        setActiveSkipSegment(null);
      }
    }
    const total = duration ?? (Number.isFinite(video.duration) ? video.duration : null);
    if (
      total && play.data?.nextFileId && markers?.outro && video.currentTime >= markers.outro.start
      && series
      && getNextSkipCount(series) >= 3
      && !autoAdvanceTriggeredRef.current
    ) {
      autoAdvanceTriggeredRef.current = true;
      autoAdvanceRef.current = true;
      void navigate({ to: "/watch/$fileId", params: { fileId: String(play.data.nextFileId) }, replace: true, state: (previous) => ({ playerFromTitle: previous.playerFromTitle }) });
      return;
    }
  }, [duration, hideBuffering, navigate, play.data?.nextFileId, play.data?.next?.title, play.data?.title, skipSegmentsQuery.data]);

  const skipCurrentSegment = useCallback(() => {
    if (!activeSkipSegment) return;
    const marker = skipSegmentsQuery.data?.[activeSkipSegment];
    if (!marker || !videoRef.current) return;
    const series = play.data?.next?.title ?? play.data?.title ?? "";
    if (series) rememberSegmentSkip(series, activeSkipSegment);
    setActiveSkipSegment(null);
    // "Skip ending" is also the natural next-episode action when one exists.
    if (activeSkipSegment === "outro" && play.data?.nextFileId) {
      if (series) rememberNextSkip(series);
      autoAdvanceRef.current = true;
      void navigate({ to: "/watch/$fileId", params: { fileId: String(play.data.nextFileId) }, replace: true, state: (previous) => ({ playerFromTitle: previous.playerFromTitle }) });
      return;
    }
    videoRef.current.currentTime = marker.end;
  }, [activeSkipSegment, navigate, play.data?.nextFileId, play.data?.next?.title, play.data?.title, skipSegmentsQuery.data]);

  // Markers arrive asynchronously; evaluate them immediately instead of waiting
  // for the next timeupdate (which may not come while paused or buffering).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setActiveSkipSegment(segmentAt(skipSegmentsQuery.data, video.currentTime));
  }, [skipSegmentsQuery.data]);

  // Focusing the player on open makes Space/K/M/F work immediately. The skin
  // only exists once the manifest resolves, so retry briefly and never steal
  // focus away from something already inside the player.
  useEffect(() => {
    const focusPlayer = () => {
      const skin = containerRef.current?.querySelector<HTMLElement>(".media-skin");
      if (!skin) return;
      const active = document.activeElement;
      if (active && active !== document.body && skin.contains(active)) return;
      skin.focus({ preventScroll: true });
    };
    focusPlayer();
    const first = setTimeout(focusPlayer, 120);
    const second = setTimeout(focusPlayer, 450);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
    };
  }, [fileId, streamUrl]);

  // Arrow/J/L seek handling. The slider's own key handler is captured here so
  // a focused thumb behaves like the player, with holds accelerating the step.
  // Seeking itself goes straight to the media element (or the live-conversion
  // restart above), exactly like the slider's pointer seeks.
  useEffect(() => {
    let activeKey: string | null = null;
    let direction: 1 | -1 | null = null;
    let startedAt = 0;

    const seekBy = (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const total = knownDuration ?? (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
      const target = video.currentTime + delta;
      video.currentTime = total == null ? Math.max(0, target) : Math.min(total, Math.max(0, target));
    };

    const applyStep = (initial: boolean) => {
      if (!direction) return;
      if (initial) {
        seekBy(direction * 10);
        return;
      }
      const heldFor = performance.now() - startedAt;
      const maxStep = effectivePath === "direct" || effectivePath === "hls" ? 30 : 10;
      const step = heldFor < 350 ? 1
        : heldFor < 800 ? 2
          : heldFor < 1_400 ? 4
            : heldFor < 2_200 ? 8
              : maxStep;
      seekBy(direction * step);
    };

    const stop = () => {
      activeKey = null;
      direction = null;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='listbox']")) return;
      const key = event.key.toLowerCase();
      const nextDirection: 1 | -1 | null =
        event.key === "ArrowRight" || key === "l" ? 1
          : event.key === "ArrowLeft" || key === "j" ? -1
            : null;
      if (!nextDirection) return;
      event.preventDefault();
      event.stopPropagation();
      if (activeKey === key) {
        applyStep(false);
        return;
      }
      activeKey = key;
      direction = nextDirection;
      startedAt = performance.now();
      applyStep(true);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== activeKey) return;
      stop();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", stop);
    };
  }, [knownDuration, effectivePath]);

  const nextEpisode = play.data?.next ?? null;
  const preparation = play.data?.optimization ?? null;
  const preparationActive = preparation?.status === "running" || preparation?.status === "queued";
  const preparationPercent = Math.round(Math.min(1, Math.max(0, preparation?.progress ?? 0)) * 100);
  const preparationRemaining = preparationEta(preparation?.etaSeconds);
  const preparationSpeed = preparation?.speed && preparation.speed > 0 ? preparation.speed : null;
  // Return to the existing detail entry so Back cannot reopen playback.
  // Direct playback links have no detail entry, so replace them with one.
  const detailItemId = play.data?.parentItemId ?? play.data?.itemId ?? null;
  const leavePlayer = useCallback(() => {
    if (router.state.location.state.playerFromTitle) {
      router.history.back();
      return;
    }
    if (detailItemId != null) {
      void navigate({ to: "/title/$itemId", params: { itemId: String(detailItemId) }, replace: true });
    } else {
      void navigate({ to: "/", replace: true });
    }
  }, [detailItemId, navigate, router]);

  return (
    <div
      ref={containerRef}
      onClick={() => setPlayerMenu(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        setPlayerMenu({ x: event.clientX, y: event.clientY });
      }}
      style={{ "--flux-caption-offset": `${subtitlePosition}px` } as CSSProperties}
      className="fixed inset-0 z-50 flex flex-col bg-black select-none overflow-hidden"
    >
      {sessionStopped && (
        <div className="absolute inset-x-0 top-16 z-[75] mx-auto w-[min(92vw,460px)] rounded-xl border border-white/15 bg-[#181818]/95 p-4 text-center text-white shadow-2xl">
          <p className="text-sm font-semibold">Playback stopped by the server owner.</p>
          <button
            type="button"
            onClick={leavePlayer}
            className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white/85 transition hover:bg-white/10"
          >
            Back to the title
          </button>
        </div>
      )}
      {showPlaybackStats && (
        <PlaybackStatsOverlay video={videoRef.current} path={play.data?.path} tick={playbackStatsTick} onClose={() => setShowPlaybackStats(false)} />
      )}
      {playerMenu && (
        <div className="fixed z-[80] min-w-44 rounded-lg border border-white/15 bg-[#171719] p-1 text-sm text-white shadow-2xl" style={{ left: Math.min(playerMenu.x, window.innerWidth - 190), top: Math.min(playerMenu.y, window.innerHeight - 54) }} onContextMenu={(event) => event.preventDefault()}>
          <button type="button" className="w-full rounded-md px-3 py-2 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white" onClick={() => { setPlayerMenu(null); setShowPlaybackStats(true); }}>Stats for nerds</button>
        </div>
      )}
      {/* Main Video View / Video.js 10 */}
      <div className="relative flex-1 flex items-center justify-center w-full h-full p-0">
        {!play.data || play.isError || play.data.path === "unsupported" ? (
          <div className="w-full max-w-md p-6 text-center rounded-2xl bg-[#181818] border border-white/10 text-white z-20">
            {play.isError ? (
              <>
                <p className="font-display text-lg font-bold">Could not start playback</p>
                <p className="mt-2 text-sm text-ink-muted">
                  {play.error instanceof Error ? play.error.message : "The server did not return a playable stream."}
                </p>
                <div className="mt-6 flex items-center justify-center gap-3">
                  <button
                    onClick={() => void play.refetch()}
                    className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/85"
                  >
                    Try again
                  </button>
                  <button
                    onClick={leavePlayer}
                    className="rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
                  >
                    Back
                  </button>
                </div>
              </>
            ) : !play.data ? (
              <div className="flex flex-col items-center gap-3 py-4">
                <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
                <p className="text-sm text-white/70">Opening…</p>
                <button
                  onClick={leavePlayer}
                  className="mt-2 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
                >
                  Back
                </button>
              </div>
            ) : preparationActive || play.isFetching ? (
              <>
                <p className="font-display text-lg font-bold">Preparing for playback</p>
                {preparation?.status === "running" ? (
                  <div className="mt-5 text-left">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-ink-muted">
                        {preparation.mode === "remux"
                          ? "Repacking the video into MP4 — no re-encoding"
                          : "Converting the tracks this browser cannot play"}
                      </span>
                      <span className="font-mono tabular-nums text-white">{preparationPercent}%</span>
                    </div>
                    <div
                      className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
                      role="progressbar"
                      aria-label="Playback preparation progress"
                      aria-valuenow={preparationPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-out"
                        style={{ transform: `scaleX(${Math.max(2, preparationPercent) / 100})` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-ink-muted">
                      {preparationRemaining ?? "Estimating time left…"}
                      {preparationSpeed ? ` · ${preparationSpeed.toFixed(1)}× realtime` : ""}
                    </p>
                  </div>
                ) : (
                  <div className="mt-5 flex flex-col items-center gap-2">
                    <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
                    <p className="text-sm text-ink-muted">
                      {preparation?.queuePosition && preparation.queuePosition > 0
                        ? `Position ${preparation.queuePosition} in the queue.`
                        : "This copy is prepared once, then it plays instantly."}
                    </p>
                  </div>
                )}
                <button
                  onClick={leavePlayer}
                  className="mt-6 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
                >
                  Back
                </button>
              </>
            ) : (
              <>
                <p className="font-display text-lg font-bold">
                  {preparationHeadline(preparation?.mode, preparation?.status ?? "none")}
                </p>
                <p className="mt-2 text-sm text-ink-muted">{play.data?.reason}</p>
                <p className="mt-4 text-sm text-ink-muted">
                  {preparation?.error ?? "This file cannot be prepared right now."}
                </p>
                <div className="mt-6 flex items-center justify-center gap-3">
                  <button
                    onClick={() => void play.refetch()}
                    className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/85"
                  >
                    Try again
                  </button>
                  <button
                    onClick={leavePlayer}
                    className="rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
                  >
                    Back
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <VideoPlayer>
              <VideoSkin
                className="w-full h-full max-w-full max-h-full aspect-video shadow-2xl"
                showErrorDialog={showMediaError}
                title={play.data?.title}
                subtitle={play.data?.subtitle?.replace(/^(?:S\d+E\d+|E\d+|\d+x\d+)\s*[·\-:–—]\s*/i, "")}
                serverAudioTracks={play.data?.audioTracks}
                selectedAudioIndex={selectedAudioIndex}
                onSelectAudioTrack={handleSelectAudioTrack}
                thumbnails={scrubThumbnails}
                onSeekDragStart={handleSeekDragStart}
                onSeekDragEnd={handleSeekDragEnd}
                subtitleOffset={subtitleOffset}
                onAdjustSubtitleOffset={handleAdjustSubtitleOffset}
                onResetSubtitleOffset={handleResetSubtitleOffset}
                subtitlePosition={subtitlePosition}
                onAdjustSubtitlePosition={handleAdjustSubtitlePosition}
                onResetSubtitlePosition={handleResetSubtitlePosition}
                chapters={play.data?.chapters}
                onSelectChapter={(start) => {
                  const video = videoRef.current;
                  if (!video) return;
                  video.currentTime = start;
                  void video.play().catch(() => {});
                }}
                qualities={play.data?.qualities}
                selectedQuality={streamQuality}
                onSelectQuality={handleSelectQuality}
                versions={play.data?.versions}
                selectedFileId={Number(fileId)}
                onSelectVersion={(nextFileId) => {
                  void navigate({
                    to: "/watch/$fileId",
                    params: { fileId: String(nextFileId) },
                    replace: true,
                    state: (previous) => ({ playerFromTitle: previous.playerFromTitle }),
                  });
                }}
              >
                <ControlsVisibility onChange={setControlsVisible} />

                {/* Top bar lives inside the skin: the skin element is what goes
                    fullscreen, so overlays outside it disappear in fullscreen. */}
                <div
                  
                  className={`pointer-events-none absolute inset-x-0 top-0 z-40 flex items-center gap-3 bg-gradient-to-b from-black/55 to-transparent px-4 pb-10 pt-3 transition-opacity duration-300 sm:px-5 ${
                    controlsVisible ? "opacity-100" : "opacity-0"
                  }`}
                >
                  <button
                    onClick={leavePlayer}
                    aria-label="Back"
                    className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                      controlsVisible ? "pointer-events-auto" : "pointer-events-none"
                    }`}
                  >
                    <ArrowLeft size={20} />
                  </button>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-white">
                      {play.data?.title}
                    </p>
                    {play.data?.subtitle && (
                      <p className="truncate text-[11px] text-white/75">{play.data.subtitle}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowPlaybackStats(true)}
                    aria-label="Show playback stats"
                    title="Stats for nerds"
                    className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-white/10 px-3 text-xs font-semibold text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${controlsVisible ? "pointer-events-auto" : "pointer-events-none"}`}
                  >
                    <Activity size={16} />
                    <span className="hidden sm:inline">Stats</span>
                  </button>
                  {controlsVisible && nextEpisode && !nextDismissed && (
                    <NextEpisodeButton next={nextEpisode} onPlay={playNextEpisode} />
                  )}
                </div>

                {activeSkipSegment && !(activeSkipSegment === "outro" && nextEpisode) && (
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); skipCurrentSegment(); }}
                    className="pointer-events-auto absolute bottom-24 right-6 z-40 inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-black shadow-xl transition hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:bottom-20 sm:right-8"
                    aria-label={skipLabel(activeSkipSegment)}
                  >
                    <SkipForward size={17} /> {skipLabel(activeSkipSegment)}
                  </button>
                )}

                {streamUrl && (
                  <Video
                    key={`${fileId}:${mediaRetryKey}`}
                    ref={(el: HTMLVideoElement | null) => {
                      videoRef.current = el;
                    }}
                    src={liveMediaSource ? undefined : streamUrl}
                    disableRemotePlayback={liveMediaSource != null}
                    autoPlay={mediaRetryKey === 0 ? restartAt?.fileId !== Number(fileId) || restartPlaybackRef.current : restartPlaybackRef.current}
                    playsInline
                    preload="auto"
                    crossOrigin="anonymous"
                    onLoadedMetadata={handleLoadedMetadata}
                    onLoadedData={handleLoadedData}
                    onEnded={handleEnded}
                    onTimeUpdate={handleTimeUpdate}
                    onPlay={() => {
                      setPlaybackActive(true);
                      hideBuffering();
                    }}
                    onPause={() => setPlaybackActive(false)}
                    onWaiting={showBufferingAfterDelay}
                    onStalled={showBufferingAfterDelay}
                    onCanPlay={hideBuffering}
                    onPlaying={() => {
                      setPlaybackActive(true);
                      hideBuffering();
                    }}
                    onError={handleMediaError}
                    className="h-full w-full object-contain"
                  >
                    {mediaTrackElements}
                  </Video>
                )}
              </VideoSkin>
            </VideoPlayer>

            {isBuffering && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/25 text-white"
              >
                <div className="h-11 w-11 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
              </div>
            )}
          </div>
        )}
      </div>

      <ProgressReporter
        bridge={{
          play: play.data,
          fileId: Number(fileId),
          queryClient,
          duration,
          videoRef,
        }}
      />
    </div>
  );
}

export const Route = createFileRoute("/watch/$fileId")({ component: WatchRoute });

function WatchRoute() {
  return <BrowserWatchRoute />;
}

function PlaybackStatsOverlay({ video, path, tick, onClose }: { video: HTMLVideoElement | null; path?: string; tick: number; onClose: () => void }) {
  const quality = video && "getVideoPlaybackQuality" in video ? video.getVideoPlaybackQuality() : null;
  const buffered = video?.buffered;
  const ahead = video && buffered ? Array.from({ length: buffered.length }, (_, index) => ({ start: buffered.start(index), end: buffered.end(index) })).find((range) => video.currentTime >= range.start && video.currentTime <= range.end)?.end : undefined;
  const bufferSeconds = ahead != null && video ? Math.max(0, ahead - video.currentTime).toFixed(1) : "—";
  const resolution = video?.videoWidth && video.videoHeight ? `${video.videoWidth} × ${video.videoHeight}` : "Waiting for video";
  return (
    <section key={tick} aria-label="Stats for nerds" className="absolute right-5 top-5 z-[80] w-72 rounded-xl border border-white/15 bg-black/85 p-4 font-mono text-xs text-white shadow-2xl backdrop-blur-md" onContextMenu={(event) => event.stopPropagation()}>
      <div className="mb-3 flex items-center justify-between font-sans text-sm font-semibold"><span>Stats for nerds</span><button type="button" onClick={onClose} className="rounded px-2 py-1 text-white/65 hover:bg-white/10 hover:text-white" aria-label="Close stats">×</button></div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-white/70">
        <dt>Playback</dt><dd className="text-right text-white">{path ?? "—"}</dd>
        <dt>Video resolution</dt><dd className="text-right text-white">{resolution}</dd>
        <dt>Current position</dt><dd className="text-right text-white">{video ? `${Math.floor(video.currentTime)}s` : "—"}</dd>
        <dt>Buffer ahead</dt><dd className="text-right text-white">{bufferSeconds}s</dd>
        <dt>Decoded frames</dt><dd className="text-right text-white">{quality?.totalVideoFrames ?? "—"}</dd>
        <dt>Dropped frames</dt><dd className="text-right text-white">{quality?.droppedVideoFrames ?? "—"}</dd>
      </dl>
      <p className="mt-3 border-t border-white/10 pt-2 font-sans text-[10px] text-white/45">Session stats update once per second while open.</p>
    </section>
  );
}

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
function ProgressReporter({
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
      bridgeRef.current.videoRef.current ?? (document.querySelector("video") as HTMLMediaElement | null);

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
