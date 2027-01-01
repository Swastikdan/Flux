/// Fullscreen browser player for `/watch/$fileId`, built on Video.js 10 and
/// the Flux playback manifest (direct, HLS, or live remux/transcode).
///
/// This component owns playback state; the `use-*` hooks beside it hold the
/// self-contained effects (live seek clock, subtitle cue sync, media
/// recovery, skip markers, keyboard), called in their original order.
import { useLayoutEffect, useEffect, useRef, useState, useCallback, useMemo } from "react";
import type { CSSProperties } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SkipForward } from "@keyline-icons/react";

import { VideoPlayer, Video } from "@videojs/react/video";

import { VideoSkin } from "@/components/videojs/video/skin";
import { api, type SubtitleTrack } from "@/client";
import { probeBrowserCaps, type PlayPath } from "@flux/api-client";
import { queries } from "@/queries";
import { useScreenWakeLock } from "@/lib/use-screen-wake-lock";
import { getPlaybackPreferences, savePlaybackPreferences } from "@/lib/playback-preferences";
import { AUTO_SKIP_COUNTDOWN_SECONDS } from "@flux/api-client";
import { subtitleMenuLabels } from "@/lib/subtitle-label";
import { skipLabel, watchLabel, type SkipSegmentKind } from "@/lib/skip-segments";
import { webKitMediaSource } from "@/components/player/live-media-source";
import { PlaybackStatsOverlay } from "@/components/player/playback-stats-overlay";
import { PlaybackStatusCard } from "@/components/player/playback-status-card";
import { ProgressReporter } from "@/components/player/progress-reporter";
import { useEpisodeNavigation } from "@/components/player/use-episode-navigation";
import { sharedStart, useLiveConversionClock } from "@/components/player/use-live-conversion-clock";
import { useMediaLifecycle } from "@/components/player/use-media-lifecycle";
import { usePlayerKeyboard } from "@/components/player/use-player-keyboard";
import { usePreferredSubtitle } from "@/components/player/use-preferred-subtitle";
import { useSubtitleCueSync } from "@/components/player/use-subtitle-cue-sync";
import { trickplayThumbnails, useTrickplayWarmup } from "@/components/player/use-trickplay-warmup";
import { diagnosticPlaybackPath } from "@/components/player/watch-helpers";
import {
  ControlsVisibility,
  PlaybackStoppedNotice,
  PlayerContextMenu,
  WatchTopBar,
} from "@/components/player/watch-chrome";

export function BrowserWatchPlayer({ fileId }: { fileId: string }) {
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
  const [restartAt, setRestartAt] = useState<{
    fileId: number;
    seconds: number;
    seq?: number;
  } | null>(null);
  const [initialPosition, setInitialPosition] = useState<{
    fileId: string;
    seconds: number;
  } | null>(null);
  const [mediaRetryKey, setMediaRetryKey] = useState(0);
  useEffect(() => {
    const onStopped = () => setSessionStopped(true);
    window.addEventListener("flux:playback-stopped", onStopped);
    return () => window.removeEventListener("flux:playback-stopped", onStopped);
  }, [fileId]);
  const restartPlaybackRef = useRef(true);
  const restartSeqRef = useRef(0);
  const pendingRestartRef = useRef<{ fileId: number; seconds: number; seq?: number } | null>(null);
  const restartDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only live conversions need the seek transaction below; direct and HLS
  // playback use Video.js' own scrubbing untouched.
  const scrubbingConversionRef = useRef(false);
  const exactSeekRef = useRef(false);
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
      if (
        video &&
        (!video.paused || video.seeking) &&
        video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
      ) {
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
        void api
          .reportPlaybackDiagnostic({
            kind: "rebuffer",
            path: diagnosticPlaybackPath(playbackPathRef.current),
            durationMs,
          })
          .catch(() => {});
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

  const play = useQuery({
    ...queries.play(Number(fileId), caps, audioChoice, qualityChoice),
    enabled: !!caps,
    // A percentage alone is not enough while a title is being prepared, so the
    // card also shows speed and time left; refresh once a second for that.
    refetchInterval: (query) => {
      const manifest = query.state.data;
      return manifest?.path === "unsupported" &&
        ["queued", "running"].includes(manifest.optimization?.status ?? "")
        ? 1000
        : false;
    },
  });

  useEffect(() => {
    if (play.data?.duration) setKnownDuration(play.data.duration);
  }, [play.data?.duration]);

  useEffect(() => {
    playbackPathRef.current = play.data?.path ?? null;
  }, [play.data?.path]);

  useEffect(() => {
    if (
      !hasInitializedAudioRef.current &&
      play.data?.audioTracks &&
      play.data.audioTracks.length > 0
    ) {
      hasInitializedAudioRef.current = true;
      const preferredIdx = play.data.selectedAudioIndex ?? 0;
      const next =
        Number.isInteger(preferredIdx) &&
        preferredIdx >= 0 &&
        preferredIdx < play.data.audioTracks.length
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
  const streamStart = !usesLiveConversion
    ? 0
    : restartAt?.fileId === Number(fileId)
      ? restartAt.seconds
      : effectivePath === "transcode"
        ? sharedStart(initialPosition?.fileId === fileId ? initialPosition.seconds : resumeAt)
        : initialPosition?.fileId === fileId
          ? initialPosition.seconds
          : resumeAt;
  const streamAudioIndex = play.data?.selectedAudioIndex ?? selectedAudioIndex;
  const streamQuality = play.data?.selectedQuality ?? "original";

  const streamUrl = useMemo(() => {
    if (!effectivePath) return null;
    return api.streamUrl(
      Number(fileId),
      effectivePath,
      streamStart || undefined,
      streamAudioIndex,
      streamQuality,
    );
  }, [fileId, effectivePath, streamStart, streamAudioIndex, streamQuality]);

  usePreferredSubtitle({ videoRef, playbackPreferences, streamUrl, tracks });

  // Scrub previews come straight from the sprite sheets listed in play data.
  // A metadata <track> was read once at load (often before extraction
  // finished) and never refreshed, so the slider usually had no thumbnails.
  const trickplay = play.data?.trickplay;
  const scrubThumbnails = useMemo(() => trickplayThumbnails(trickplay), [trickplay]);

  const subtitleLabels = subtitleMenuLabels(tracks);
  const mediaTrackElements = (
    <>
      {tracks.map((t, index) => (
        <track
          key={t.track}
          label={subtitleLabels[index]}
          kind="subtitles"
          src={api.subtitlesUrl(
            Number(fileId),
            t.track.endsWith(".vtt") ? t.track : `${t.track}.vtt`,
          )}
          srcLang={t.language ?? undefined}
          default={playbackPreferences.autoSubtitles && t.isDefault}
        />
      ))}
    </>
  );

  useTrickplayWarmup(play.data?.trickplay);

  useEffect(() => {
    if (!streamUrl) return;
    setIsBuffering(true);
    return () => {
      if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current);
      if (stallRecoveryTimerRef.current) clearTimeout(stallRecoveryTimerRef.current);
    };
  }, [streamUrl]);

  const duration = knownDuration ?? play.data?.watch?.duration ?? undefined;

  const { handleSeekDragStart, handleSeekDragEnd } = useLiveConversionClock({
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
  });

  useSubtitleCueSync({
    videoRef,
    appliedCueOffsetRef,
    subtitleOffset,
    usesLiveConversion,
    streamStart,
    tracks,
    fileId,
    streamUrl,
    mediaRetryKey,
  });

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

  // Audio track switching handler
  const handleSelectAudioTrack = useCallback(
    (index: number) => {
      if (index === selectedAudioIndex) return;
      const video = videoRef.current;
      const currentPos = video?.currentTime ?? streamStart;
      restartPlaybackRef.current = !video?.paused;
      setSelectedAudioIndex(index);
      setAudioChoice(index);
      const next = { fileId: Number(fileId), seconds: currentPos, seq: ++restartSeqRef.current };
      pendingRestartRef.current = next;
      setRestartAt(next);
    },
    [fileId, selectedAudioIndex, streamStart],
  );

  // Quality switching: restart from the current source position, either as a
  // scaled live conversion or back on the original stream.
  const handleSelectQuality = useCallback(
    (quality: string) => {
      if (quality === streamQuality) return;
      const video = videoRef.current;
      const currentPos = video?.currentTime ?? streamStart;
      restartPlaybackRef.current = !video?.paused;
      setQualityChoice(quality);
      savePlaybackPreferences({ quality });
      const next = {
        fileId: Number(fileId),
        seconds: quality === "original" ? currentPos : sharedStart(currentPos),
        seq: ++restartSeqRef.current,
      };
      pendingRestartRef.current = next;
      setRestartAt(next);
    },
    [fileId, streamQuality, streamStart],
  );

  const { handleLoadedMetadata, handleLoadedData, handleMediaError } = useMediaLifecycle({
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
  });

  const {
    handleEnded,
    playNextEpisode,
    handleTimeUpdate,
    skipCurrentSegment,
    watchCurrentSegment,
    autoSkipCountdown,
  } = useEpisodeNavigation({
    videoRef,
    fileId,
    play,
    skipSegmentsQuery,
    duration,
    navigate,
    hideBuffering,
    setPlaybackActive,
    setNextDismissed,
    activeSkipSegment,
    setActiveSkipSegment,
    autoAdvanceRef,
    autoAdvanceTriggeredRef,
    exactSeekRef,
  });

  usePlayerKeyboard({ containerRef, videoRef, fileId, streamUrl, knownDuration, effectivePath });

  const nextEpisode = play.data?.next ?? null;
  // Return to the existing detail entry so Back cannot reopen playback.
  // Direct playback links have no detail entry, so replace them with one.
  const detailItemId = play.data?.parentItemId ?? play.data?.itemId ?? null;
  const leavePlayer = useCallback(() => {
    if (router.state.location.state.playerFromTitle) {
      router.history.back();
      return;
    }
    if (detailItemId != null) {
      void navigate({
        to: "/title/$itemId",
        params: { itemId: String(detailItemId) },
        replace: true,
      });
    } else {
      void navigate({ to: "/", replace: true });
    }
  }, [detailItemId, navigate, router]);

  return (
    <div
      ref={containerRef}
      onClick={() => setPlayerMenu(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && playerMenu) {
          event.stopPropagation();
          setPlayerMenu(null);
          containerRef.current?.querySelector<HTMLElement>(".media-skin")?.focus();
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        setPlayerMenu({ x: event.clientX, y: event.clientY });
      }}
      style={{ "--flux-caption-offset": `${subtitlePosition}px` } as CSSProperties}
      className="fixed inset-0 z-50 flex flex-col bg-black select-none overflow-hidden"
    >
      {sessionStopped && <PlaybackStoppedNotice leavePlayer={leavePlayer} />}
      {showPlaybackStats && (
        <PlaybackStatsOverlay
          video={videoRef.current}
          path={play.data?.path}
          tick={playbackStatsTick}
          onClose={() => setShowPlaybackStats(false)}
        />
      )}
      {playerMenu && (
        <PlayerContextMenu
          position={playerMenu}
          onShowStats={() => {
            setPlayerMenu(null);
            setShowPlaybackStats(true);
          }}
        />
      )}
      {/* Main Video View / Video.js 10 */}
      <div className="relative flex-1 flex items-center justify-center w-full h-full p-0">
        {!play.data || play.isError || play.data.path === "unsupported" ? (
          <PlaybackStatusCard play={play} leavePlayer={leavePlayer} />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <VideoPlayer>
              <VideoSkin
                className="w-full h-full max-w-full max-h-full aspect-video shadow-2xl"
                showErrorDialog={showMediaError}
                title={play.data?.title}
                subtitle={play.data?.subtitle?.replace(
                  /^(?:S\d+E\d+|E\d+|\d+x\d+)\s*[·\-:–—]\s*/i,
                  "",
                )}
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
                <WatchTopBar
                  controlsVisible={controlsVisible}
                  title={play.data?.title}
                  subtitle={play.data?.subtitle}
                  nextEpisode={nextEpisode}
                  nextDismissed={nextDismissed}
                  leavePlayer={leavePlayer}
                  onShowStats={() => setShowPlaybackStats(true)}
                  playNextEpisode={playNextEpisode}
                />

                {autoSkipCountdown ? (
                  <div className="pointer-events-auto absolute bottom-24 right-6 z-40 flex items-center gap-2.5 sm:bottom-20 sm:right-8">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        watchCurrentSegment();
                      }}
                      className="inline-flex h-11 items-center rounded-full border border-white/20 bg-zinc-900/85 px-5 text-sm font-semibold text-white shadow-xl backdrop-blur-md transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      aria-label={watchLabel(autoSkipCountdown.kind)}
                    >
                      {watchLabel(autoSkipCountdown.kind)}
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        skipCurrentSegment();
                      }}
                      className="relative inline-flex h-11 items-center gap-2 overflow-hidden rounded-full bg-white px-5 text-sm font-bold text-black shadow-xl transition hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      aria-label={skipLabel(autoSkipCountdown.kind)}
                    >
                      <SkipTimer
                        key={JSON.stringify([
                          fileId,
                          autoSkipCountdown.kind,
                          autoSkipCountdown.end,
                        ])}
                        kind={autoSkipCountdown.kind}
                        videoRef={videoRef}
                        onExpire={skipCurrentSegment}
                      />
                    </button>
                  </div>
                ) : (
                  activeSkipSegment &&
                  !(activeSkipSegment === "outro" && nextEpisode) && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        skipCurrentSegment();
                      }}
                      className="pointer-events-auto absolute bottom-24 right-6 z-40 inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-black shadow-xl transition hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:bottom-20 sm:right-8"
                      aria-label={skipLabel(activeSkipSegment)}
                    >
                      <SkipForward size={17} /> {skipLabel(activeSkipSegment)}
                    </button>
                  )
                )}

                {streamUrl && (
                  <Video
                    key={`${fileId}:${mediaRetryKey}`}
                    ref={(el: HTMLVideoElement | null) => {
                      videoRef.current = el;
                    }}
                    src={liveMediaSource ? undefined : streamUrl}
                    disableRemotePlayback={liveMediaSource != null}
                    autoPlay={
                      mediaRetryKey === 0
                        ? restartAt?.fileId !== Number(fileId) || restartPlaybackRef.current
                        : restartPlaybackRef.current
                    }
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

function SkipTimer({
  kind,
  videoRef,
  onExpire,
}: {
  kind: SkipSegmentKind;
  videoRef: { current: HTMLVideoElement | null };
  onExpire: () => void;
}) {
  const [remainingMs, setRemainingMs] = useState(AUTO_SKIP_COUNTDOWN_SECONDS * 1000);
  const expire = useRef(onExpire);
  useLayoutEffect(() => {
    expire.current = onExpire;
  }, [onExpire]);
  useLayoutEffect(() => {
    let remaining = AUTO_SKIP_COUNTDOWN_SECONDS * 1000;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      const video = videoRef.current;
      if (!video || video.paused || video.seeking || video.readyState < 3) return;
      remaining -= delta;
      if (remaining <= 0) {
        window.clearInterval(timer);
        expire.current();
      } else {
        setRemainingMs(remaining);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [videoRef]);
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute inset-0 origin-left bg-black/15 motion-safe:transition-transform duration-75"
        style={{
          transform: `scaleX(${Math.min(1, Math.max(0, 1 - remainingMs / (AUTO_SKIP_COUNTDOWN_SECONDS * 1000)))})`,
        }}
      />
      <span className="relative inline-flex items-center gap-2">
        <SkipForward size={17} />
        {skipLabel(kind)} · {Math.max(1, Math.ceil(remainingMs / 1000))}s
      </span>
    </>
  );
}
