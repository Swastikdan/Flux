import { useCastPlayback } from "@/features/player/hooks/use-cast-playback";
import { useSleepTimer, type PlaybackSleepTimer } from "@/features/player/hooks/use-sleep-timer";
import { updateNativePlayer } from "@/features/player/lib/native-player";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import React, { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import Reanimated from "react-native-reanimated";
import { GestureDetector } from "react-native-gesture-handler";
import { LinearGradient } from "expo-linear-gradient";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useKeepAwake } from "expo-keep-awake";
import {
  isPictureInPictureSupported,
  useVideoPlayer,
  VideoView,
  type VideoPlayer,
} from "expo-video";
import {
  Animated,
  AppState,
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { nativeMedia } from "@/core/native-media/bridge";
import { useClient } from "@/core/client/client-provider";
import { isServerId } from "@/core/server/server-catalog";
import type { Playability } from "@/core/library/catalog-api";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { easings } from "@/shared/theme";
import { Notice } from "@/shared/ui/notice";
import { PlaybackTrackPanels } from "@/features/player/components/playback-track-panels";
import { BottomToolbar } from "@/features/player/components/bottom-toolbar";
import { PlayerDrawer } from "@/features/player/components/player-drawer";
import { PlayerGestureHud } from "@/features/player/components/player-gesture-hud";
import { PlayerLoading } from "@/features/player/components/player-loading";
import { SeekSideOverlay } from "@/features/player/components/seek-side-overlay";
import { SpeedPanel } from "@/features/player/components/speed-panel";
import { TimelineBar } from "@/features/player/components/timeline-bar";
import { usePlayerControls } from "@/features/player/hooks/use-player-controls";
import { usePlayerGestures } from "@/features/player/hooks/use-player-gestures";
import { bufferOptionsForDuration } from "@/features/player/lib/player-buffer";
import {
  HOLD_TO_BOOST_MS,
  SEEK_BURST_MS,
  seekLanded,
  shouldShowPlayerLoading,
} from "@/features/player/lib/player-interactions";
import { PlaybackCornerControls, PlaybackTitle, PlaybackTransport, ScrubPreview } from "@/features/player/components/playback-chrome";
import { PlaybackEndActions, SkipSegmentButton } from "@/features/player/components/playback-pills";
import { BoostBadge, FitToast, LockedOverlay, OptimizedBadge, SubtitleText } from "@/features/player/components/playback-video-overlays";
import { ResumePrompt } from "@/features/player/components/resume-prompt";
import { usePlaybackBoost } from "@/features/player/hooks/use-playback-boost";
import { usePlaybackEpisodes } from "@/features/player/hooks/use-playback-episodes";
import { usePlaybackSkipResource, usePlaybackSkips } from "@/features/player/hooks/use-playback-skips";
import { usePlaybackTracks } from "@/features/player/hooks/use-playback-tracks";
import { playbackChromeTitle, type SourceChoice } from "@/features/player/lib/playback-source";

export function PlaybackScreen({
  initial,
  back,
  next,
  onlineNext,
  onNextOnline,
  externalSource,
  addExternalToLibrary,
  sharedSleepTimer,
}: {
  initial: Playability;
  back: () => void;
  next: (id: number) => void;
  /** A missing next episode that should continue on the online source. */
  onlineNext?: { season: number; episode: number; title: string } | null;
  onNextOnline?: () => void;
  externalSource?: string;
  addExternalToLibrary?: () => void;
  sharedSleepTimer?: PlaybackSleepTimer;
}) {
  useKeepAwake();
  const { api, preferences, updatePreferences, progress } =
    useClient();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [manifest, setManifest] = useState(initial);
  const [choice, setChoice] = useState<SourceChoice>(() => {
    const base: SourceChoice = {
      path: initial.path,
      audio: initial.selectedAudioIndex || 0,
      start: 0,
      revision: 0,
    };
    // Lower qualities exist only for Flux Server titles; device files and
    // external sources always play the original.
    const preferred = preferences.serverQuality;
    if (
      externalSource ||
      !isServerId(initial.fileId) ||
      preferred === "original" ||
      !initial.qualities?.some((option) => option.id === preferred)
    )
      return base;
    const uri = api.qualityStream(initial.fileId, preferred, 0, base.audio);
    return uri ? { ...base, uri, quality: preferred, offset: 0 } : base;
  });
  const initialResume =
    initial.watch && !initial.watch.played && initial.watch.position > 15
      ? initial.watch.position
      : 0;
  const [resume, setResume] = useState(initialResume > 0);
  const awaitingResume = useRef(initialResume > 0);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(
    initial.duration || initial.watch?.duration || 0,
  );
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState("loading");
  const [hasLoaded, setHasLoaded] = useState(false);
  const [bufferedPosition, setBufferedPosition] = useState(0);
  const bufferedPositionRef = useRef(0);
  useLayoutEffect(() => { bufferedPositionRef.current = bufferedPosition; }, [bufferedPosition]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [optimizing, setOptimizing] = useState(false);
  const remux = useRef<{ id: string; originalPosition: number; target?: number; resume?: boolean } | null>(null);
  const originalUri = externalSource ?? (manifest.path === "unsupported" ? "" : api.stream(manifest.fileId));
  const originalHeaders = externalSource ? undefined : api.streamHeaders(manifest.fileId);
  const serverQualities =
    !externalSource && isServerId(manifest.fileId) ? manifest.qualities ?? [] : [];
  const liveRestart = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);
  const skips = usePlaybackSkipResource(api, manifest.fileId, externalSource);
  const [scrub, setScrub] = useState<number | null>(null);
  const [scrubCancelling, setScrubCancelling] = useState(false);
  const [seekNotice, setSeekNotice] = useState<{
    seconds: number;
    id: number;
  } | null>(null);
  const seekNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boostHold = useRef<{ start: () => void; end: () => void }>({
    start: () => {},
    end: () => {},
  });
  const onHoldStart = useEventCallback(() => boostHold.current.start());
  const onHoldEnd = useEventCallback(() => boostHold.current.end());
  const {
    visible,
    setVisible,
    menu,
    setMenu,
    speedPanel,
    setSpeedPanel,
    audioPanel,
    setAudioPanel,
    locked,
    lockedRef,
    unlockHint,
    reveal,
    lockScreen,
    unlockScreen,
    showUnlockHint,
    lastInteraction,
    toggleControls,
    touchControls,
  } = usePlayerControls({ playing, status, scrub });
  const playerRef = useRef<VideoPlayer | null>(null);
  const {
    fitMode,
    zoomStyle,
    brightnessStyle,
    brightnessValue,
    volumeValue,
    applyFit,
    adjusting,
    videoGestures,
    setViewportWidth,
    onTap,
    onHoldStart: beginHold,
    onHoldEnd: finishHold,
    fitToast,
    toastOpacity,
    toastScale,
    showFitToast,
  } = usePlayerGestures({
    hasLoaded,
    height: win.height,
    locked,
    reduceMotion,
    seekBy: (seconds) => seekWithFeedback(seconds),
    seekSeconds: preferences.seekSeconds,
    toggleControls,
    controlsVisible: visible,
    enabled: !locked && !resume && !menu && !speedPanel && !audioPanel,
    onVolumeChange: (level) => {
      if (playerRef.current) playerRef.current.volume = level;
    },
    onHoldStart,
    onHoldEnd,
  });
  const isTvShow = Boolean(
    manifest.parentItemId ||
    manifest.seasonNumber != null ||
    manifest.episodeNumber != null ||
    manifest.episodes?.length,
  );
  const sortedEpisodes = usePlaybackEpisodes(api, manifest);
  const [ended, setEnded] = useState(false);
  const [countdown, setCountdown] = useState(10);
  const [autoNextCancelled, setAutoNextCancelled] = useState(false);
  const expectedUri = useRef("");

  const video = useRef<VideoView>(null);
  const offset = useRef(0);
  const currentPosition = useRef(0);
  const pendingSeek = useRef<{ target: number; until: number } | null>(null);
  const seekWatchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekUnsupported = useRef(false);
  const scrubRef = useRef(scrub);
  useLayoutEffect(() => { scrubRef.current = scrub; }, [scrub]);
  const durationRef = useRef(duration);
  useLayoutEffect(() => { durationRef.current = duration; }, [duration]);
  const mounted = useRef(true);
  const pip = useRef(false);
  const pipStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preferencesRef = useRef(preferences);
  useLayoutEffect(() => { preferencesRef.current = preferences; }, [preferences]);
  const lastSaved = useRef(0);
  const chosenStart = useRef(0);
  const autoplay = useRef(true);
  const initialized = useRef(false);
  const [chromeIn] = React.useState(() => new Animated.Value(1));
  const player = useVideoPlayer(null, (instance) => {
    instance.bufferOptions = bufferOptionsForDuration(initial.duration || 0);
    instance.timeUpdateEventInterval = 0.5;
    // Background play keeps audio running with a media notification; without
    // it, Expo pauses when the view is not entering PiP.
    instance.staysActiveInBackground = preferencesRef.current.backgroundPlay;
    instance.showNowPlayingNotification = preferencesRef.current.backgroundPlay;
    instance.keepScreenOnWhilePlaying = true;
  });
  const tracks = usePlaybackTracks({
    initial,
    manifest,
    player,
    position,
    setMessage,
  });
  const {
    loadAudioTracks, subVertical, setSubVertical, loadSubtitleTracks, text,
  } = tracks;
  useEffect(() => {
    playerRef.current = player;
  }, [player]);
  useEffect(() => {
    // Keep the native player in sync when the toggle is changed from the
    // in-player settings sheet instead of the app Settings screen.
    try {
      updateNativePlayer(
        player,
        "staysActiveInBackground",
        preferences.backgroundPlay,
      );
      updateNativePlayer(
        player,
        "showNowPlayingNotification",
        preferences.backgroundPlay,
      );
    } catch {
      /* The player was released while the screen was closing. */
    }
  }, [player, preferences.backgroundPlay]);
  useEffect(() => {
    updateNativePlayer(player, "bufferOptions", bufferOptionsForDuration(duration));
  }, [player, duration]);
  const { boosting, endBoost } = usePlaybackBoost({
    player,
    ended,
    preferencesRef,
    holdRef: boostHold,
  });
  const save = useCallback(
    (completed = false, sync = false) => {
      if (!manifest.itemId || !initialized.current || pendingSeek.current || awaitingResume.current || remux.current?.resume) return;
      const length = durationRef.current;
      void progress
        .record({
          itemId: manifest.itemId,
          position: currentPosition.current,
          duration: length || undefined,
          played:
            completed ||
            (length > 0 && currentPosition.current >= length * 0.95),
          updatedAt: Date.now(),
        })
        .then(() => (sync ? progress.flush(api) : undefined))
        .catch(() => {});
    },
    [api, manifest.itemId, progress],
  );
  const castEnded = useRef(false);
  const endCastSleepTimer = useRef<() => void>(() => {});
  const cast = useCastPlayback(
    (state, first) => {
      if (first) {
        castEnded.current = false;
        player.pause();
        setAutoNextCancelled(true);
        setMessage("Playing on TV.");
      }
      currentPosition.current = state.position;
      setPosition(state.position);
      setPlaying(Boolean(state.playing));
      if (state.finished) {
        if (castEnded.current) return;
        castEnded.current = true;
        save(true, true);
        endCastSleepTimer.current();
        setEnded(true);
      } else if (Date.now() - lastSaved.current > 5000) {
        castEnded.current = false;
        lastSaved.current = Date.now();
        save();
      }
    },
    () => {
      updateNativePlayer(player, "currentTime", currentPosition.current);
      setPlaying(false);
      setMessage("Casting ended. Press play to continue here.");
    },
    setMessage,
  );
  const casting = cast.activeRef;
  const sleepPaused = useRef(false);
  const sleep = useSleepTimer(() => {
    sleepPaused.current = true;
    if (casting.current) cast.command("pause");
    else player.pause();
    setAutoNextCancelled(true);
    save(false, true);
    setMessage("Sleep timer ended.");
  }, sharedSleepTimer);
  const finishSleepTimer = sleep.finish;
  useLayoutEffect(() => { endCastSleepTimer.current = finishSleepTimer; }, [finishSleepTimer]);
  const seekBurst = useRef({ seconds: 0, at: 0 });
  const releaseOptimizedCopy = useEventCallback(() => {
    if (!remux.current) return;
    nativeMedia?.releasePlaybackRemux?.(remux.current.id);
    remux.current = null;
  });
  const prepareOptimizedCopy = useEventCallback(async (target?: number, resumePlayback: boolean = false) => {
    const media = nativeMedia;
    if (!media?.createPlaybackRemux || !media.preparePlaybackRemux ||
        !media.releasePlaybackRemux || !/^(file|content):\/\//.test(originalUri)) {
      if (target !== undefined) setMessage("Seeking is unavailable for this video on this device.");
      return;
    }
    seekUnsupported.current = true;
    setOptimizing(true);
    try {
      const job = {
        id: media.createPlaybackRemux(),
        originalPosition: currentPosition.current,
        target,
        resume: resumePlayback,
      };
      remux.current = job;
      const uri = await media.preparePlaybackRemux(job.id, originalUri);
      if (!mounted.current || remux.current !== job) return;
      if (casting.current || (job.target === undefined && player.duration > 0 && player.currentTime >= player.duration)) {
        releaseOptimizedCopy();
        return;
      }
      job.originalPosition = currentPosition.current;
      save(false, true);
      const start = job.target ?? job.originalPosition;
      const shouldPlay = job.resume || player.playing;
      job.resume = false;
      job.target = undefined;
      setChoice((old) => ({ ...old, uri, start, autoplay: shouldPlay }));
      reveal();
      setMessage("Using an optimized version for seeking. Embedded subtitles may be unavailable.");
    } catch {
      if (!mounted.current) return;
      const failed = remux.current;
      releaseOptimizedCopy();
      if (failed?.target !== undefined) {
        setMessage("Couldn’t prepare a seekable copy. Playing the original version.");
      }
      if (failed?.resume && !sleepPaused.current) player.play();
    } finally {
      if (mounted.current) setOptimizing(false);
    }
  });
  const restoreOriginal = useEventCallback(() => {
    if (!choice.uri || !remux.current) return false;
    const start = remux.current.originalPosition;
    seekUnsupported.current = true;
    releaseOptimizedCopy();
    setChoice((old) => ({ ...old, uri: undefined, start, revision: old.revision + 1 }));
    setMessage("Couldn’t play the optimized version. Returning to the original.");
    return true;
  });
  // Some containers (notably Matroska files without a usable cue index) make
  // ExoPlayer snap back to the start instead of honouring a seek. Check where
  // the player actually landed before preparing an indexed copy.
  const verifySeek = useEventCallback((target: number, attempt: number) => {
    const check = (nextAttempt: number) => {
      if (seekWatchdog.current) clearTimeout(seekWatchdog.current);
      seekWatchdog.current = setTimeout(() => {
        seekWatchdog.current = null;
        if (!mounted.current || casting.current) return;
        let actual = 0;
        try {
          actual = offset.current + player.currentTime;
        } catch {
          return;
        }
        if (seekLanded(target, actual)) {
          pendingSeek.current = null;
          currentPosition.current = actual;
          setPosition(actual);
          try {
            updateNativePlayer(player, "seekTolerance", {
              toleranceBefore: 0.5,
              toleranceAfter: 0.5,
            });
          } catch {
            /* The player was released while the check was pending. */
          }
          return;
        }
        if (nextAttempt === 0) {
          try {
            updateNativePlayer(player, "seekTolerance", {
              toleranceBefore: 3,
              toleranceAfter: 3,
            });
          } catch {
            /* Fall through to the retry below. */
          }
          pendingSeek.current = { target, until: Date.now() + 4000 };
          updateNativePlayer(player, "currentTime", Math.max(0, target - offset.current));
          check(1);
          return;
        }
        pendingSeek.current = null;
        currentPosition.current = actual;
        setPosition(actual);
        if (!seekUnsupported.current && !choice.uri && !remux.current) {
          seekUnsupported.current = true;
          void prepareOptimizedCopy(target);
        } else {
          setMessage("This video could not seek to the requested position.");
        }
      }, nextAttempt === 0 ? 1800 : 2200);
    };
    check(attempt);
  });
  /** The same source, restarted at `start` when it is a live quality stream. */
  const sourceAt = (old: SourceChoice, start: number, resume?: boolean): SourceChoice => {
    const next = { ...old, start, revision: old.revision + 1, autoplay: resume ?? old.autoplay };
    if (!old.quality) return next;
    const uri = api.qualityStream(manifest.fileId, old.quality, start, old.audio);
    return uri ? { ...next, uri, offset: start } : { ...next, uri: undefined, quality: undefined, offset: undefined };
  };
  // Map the native audio selection to the server's track index, so a scaled
  // stream keeps the language the viewer is listening to.
  const serverAudioIndex = () => {
    const language = player.audioTrack?.language?.toLowerCase().split(/[-_]/, 1)[0];
    const tracks = manifest.audioTracks ?? [];
    const index = language
      ? tracks.findIndex((track) => track.language?.toLowerCase().split(/[-_]/, 1)[0] === language)
      : -1;
    return index >= 0 ? index : manifest.selectedAudioIndex || 0;
  };
  const chooseQuality = useEventCallback((quality: string) => {
    const current = choice.quality ?? "original";
    if (quality === current) return;
    updatePreferences({ serverQuality: quality });
    const start = currentPosition.current;
    const resume = player.playing;
    if (liveRestart.current) {
      clearTimeout(liveRestart.current);
      liveRestart.current = null;
    }
    if (quality === "original") {
      setChoice((old) => ({ ...old, uri: undefined, quality: undefined, offset: undefined, start, autoplay: resume, revision: old.revision + 1 }));
      return;
    }
    const audio = serverAudioIndex();
    const uri = api.qualityStream(manifest.fileId, quality, start, audio);
    if (!uri) return;
    setChoice((old) => ({ ...old, uri, quality, offset: start, audio, start, autoplay: resume, revision: old.revision + 1 }));
    const label = serverQualities.find((option) => option.id === quality)?.label ?? `${quality}p`;
    setMessage(`Streaming at ${label}. Flux Server converts it while you watch.`);
  });
  const restoreFullQuality = useEventCallback(() => {
    if (!choice.quality) return false;
    const start = currentPosition.current;
    setChoice((old) => ({ ...old, uri: undefined, quality: undefined, offset: undefined, start, revision: old.revision + 1 }));
    setMessage("The server couldn’t convert this quality right now. Playing the original.");
    return true;
  });
  const seek = useEventCallback((seconds: number) => {
    const target = Math.max(
      0,
      Math.min(duration || Number.MAX_SAFE_INTEGER, seconds),
    );
    setScrub(null);
    setScrubCancelling(false);
    setEnded(false);
    setCountdown(10);
    setAutoNextCancelled(false);
    reveal();
    if (casting.current) {
      cast.command("seek", target);
      return;
    }
    if (choice.quality && choice.uri) {
      // A live conversion cannot seek outside what it has already sent:
      // jump inside the buffer, otherwise restart the stream at the target.
      const relative = target - offset.current;
      if (initialized.current && relative >= 0 && target <= bufferedPositionRef.current) {
        updateNativePlayer(player, "currentTime", relative);
        currentPosition.current = target;
        setPosition(target);
        return;
      }
      currentPosition.current = target;
      setPosition(target);
      pendingSeek.current = { target, until: Date.now() + 15000 };
      if (liveRestart.current) clearTimeout(liveRestart.current);
      const resume = player.playing || autoplay.current;
      liveRestart.current = setTimeout(() => {
        liveRestart.current = null;
        setChoice((old) => sourceAt(old, target, resume));
      }, 350);
      return;
    }
    if (remux.current && !choice.uri) {
      remux.current.target = target;
      return;
    }
    if (!initialized.current) return;
    pendingSeek.current = { target, until: Date.now() + 4000 };
    updateNativePlayer(player, "currentTime", target);
    currentPosition.current = target;
    setPosition(target);
    verifySeek(target, 0);
  });
  const startPlayback = useEventCallback((start: number) => {
    awaitingResume.current = false;
    setResume(false);
    reveal();
    if (choice.quality && choice.uri && start > 0) {
      // A live quality stream restarts at the resume point instead of seeking.
      autoplay.current = true;
      seek(start);
      return;
    }
    if (!initialized.current) {
      chosenStart.current = start;
      autoplay.current = true;
      return;
    }
    if (start > 0 && remux.current && !choice.uri) {
      remux.current.target = start;
      remux.current.resume = true;
      return;
    }
    if (start > 0) seek(start);
    if (!sleepPaused.current) player.play();
  });
  const seekWithFeedback = useEventCallback((seconds: number) => {
    const now = Date.now();
    const previous = seekBurst.current;
    const repeated =
      now - previous.at < SEEK_BURST_MS &&
      Math.sign(previous.seconds) === Math.sign(seconds);
    const total = repeated ? previous.seconds + seconds : seconds;
    seekBurst.current = { seconds: total, at: now };
    seek((remux.current?.target ?? currentPosition.current) + seconds);
    triggerHaptic("light");
    setSeekNotice({ seconds: total, id: now });
    if (seekNoticeTimer.current) clearTimeout(seekNoticeTimer.current);
    seekNoticeTimer.current = setTimeout(
      () => setSeekNotice(null),
      SEEK_BURST_MS,
    );
  });
  useEffect(
    () => () => {
      if (seekNoticeTimer.current) clearTimeout(seekNoticeTimer.current);
      if (seekWatchdog.current) clearTimeout(seekWatchdog.current);
      if (liveRestart.current) clearTimeout(liveRestart.current);
    },
    [],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pipStopTimer.current) {
        clearTimeout(pipStopTimer.current);
        pipStopTimer.current = null;
      }
      releaseOptimizedCopy();
    };
  }, [releaseOptimizedCopy]);
  useEffect(() => {
    const subs = [
      player.addListener("timeUpdate", (e) => {
        if (!initialized.current || casting.current) return;
        const value = offset.current + e.currentTime;
        setBufferedPosition(Math.max(0, offset.current + e.bufferedPosition));
        if (scrubRef.current != null) return;
        const pending = pendingSeek.current;
        if (pending && Date.now() < pending.until && !seekLanded(pending.target, value)) return;
        if (pending && seekLanded(pending.target, value)) {
          pendingSeek.current = null;
          if (seekWatchdog.current) {
            clearTimeout(seekWatchdog.current);
            seekWatchdog.current = null;
          }
        } else {
          pendingSeek.current = null;
        }
        currentPosition.current = value;
        setPosition(value);
        if (Date.now() - lastSaved.current > 5000) {
          lastSaved.current = Date.now();
          save();
        }
      }),
      player.addListener("playingChange", (e) => {
        if (casting.current) return;
        setPlaying(e.isPlaying);
        if (!e.isPlaying) {
          endBoost();
          save(false, true);
        }
      }),
      player.addListener("statusChange", (e) => {
        setStatus(e.status);
        if (e.status === "loading" || e.status === "error") endBoost();
        if (e.status === "loading" && initialized.current) {
          touchControls();
          setVisible(true);
        }
        if (e.status === "error") {
          if (restoreOriginal()) return;
          if (restoreFullQuality()) return;
          setError(
            "This device could not play the original file. Its video, audio or container format may be unsupported.",
          );
          setVisible(true);
        }
      }),
      player.addListener("sourceLoad", (e) => {
        if (
          !mounted.current ||
          (typeof e.videoSource === "object" &&
            e.videoSource?.uri !== expectedUri.current)
        )
          return;
        setHasLoaded(true);
        loadAudioTracks(e.availableAudioTracks);
        loadSubtitleTracks(e.availableSubtitleTracks);
        // A source can be reloaded while a seek is in flight (for example after
        // a decoder restart). Keep the requested target instead of falling back
        // to the initial resume point and looking like playback restarted.
        const pending = pendingSeek.current;
        const start =
          pending && Date.now() < pending.until
            ? pending.target
            : chosenStart.current;
        const shouldPrepare = !initialized.current && expectedUri.current === originalUri &&
          !seekUnsupported.current && e.isSeekable === false && e.availableVideoTracks.length > 0;
        if (shouldPrepare) void prepareOptimizedCopy(start > 0 ? start : undefined, start > 0);
        const queuedResume = start > 0 && Boolean(remux.current?.resume);
        const value = queuedResume ? 0 : Math.max(0, start - offset.current);
        if (!initialized.current && start > 0 && !queuedResume) {
          pendingSeek.current = { target: start, until: Date.now() + 4000 };
          verifySeek(start, seekUnsupported.current ? 1 : 0);
        }
        updateNativePlayer(player, "currentTime", value);
        currentPosition.current = queuedResume ? 0 : start;
        setPosition(currentPosition.current);
        if (!durationRef.current && e.duration > 0) setDuration(e.duration);
        initialized.current = true;
        setEnded(false);
        updateNativePlayer(player, "playbackRate", preferencesRef.current.playbackRate);
        if (!awaitingResume.current && !queuedResume && !sleepPaused.current && autoplay.current) player.play();
        else player.pause();
      }),
      player.addListener("playToEnd", () => {
        if (!initialized.current || casting.current) return;
        finishSleepTimer();
        if (currentPosition.current <= 10) return;
        save(true, true);
        setEnded(true);
        setVisible(true);
      }),
    ];
    return () => {
      save(false, true);
      subs.forEach((s) => s.remove());
    };
  }, [player, save, lastInteraction, loadAudioTracks, loadSubtitleTracks, setVisible, touchControls, endBoost, finishSleepTimer, casting, restoreOriginal, restoreFullQuality, verifySeek, prepareOptimizedCopy, originalUri, originalHeaders]);
  const [previousChoice, setPreviousChoice] = useState(choice);
  if (previousChoice !== choice) {
    setPreviousChoice(choice);
    setError("");
    setStatus("loading");
    setHasLoaded(false);
    setBufferedPosition(0);
  }
  useEffect(() => {
    if (choice.path === "unsupported") return;
    let live = true;
    initialized.current = false;
    pendingSeek.current = null;
    if (choice.uri) seekUnsupported.current = false;
    if (seekWatchdog.current) {
      clearTimeout(seekWatchdog.current);
      seekWatchdog.current = null;
    }
    try {
      updateNativePlayer(player, "seekTolerance", {
        toleranceBefore: 0.5,
        toleranceAfter: 0.5,
      });
    } catch {
      /* The player is being recreated. */
    }
    offset.current = choice.uri && choice.quality ? choice.offset ?? 0 : 0;
    chosenStart.current = choice.start;
    autoplay.current = choice.autoplay ?? true;
    const uri = choice.uri ?? originalUri;
    expectedUri.current = uri;
    void player
      .replaceAsync({
        uri,
        headers: originalHeaders,
        contentType: "auto",
        metadata: {
          title: manifest.title || "Flux",
          artist: manifest.subtitle || undefined,
        },
      })
      .catch(() => {
        if (live && !restoreOriginal())
          setError(
            "Could not open this local video. Check file access, then retry.",
          );
      });
    return () => {
      live = false;
    };
  }, [choice, originalHeaders, originalUri, manifest.title, manifest.subtitle, player, restoreOriginal]);
  const { activeSkip, skipLabel } = usePlaybackSkips({
    fileId: manifest.fileId,
    skips,
    duration,
    position,
    autoSkip: preferences.autoSkip,
    canSkip: scrub == null && status !== "loading" && !resume,
    seek,
  });
  const hasNextEpisode = Boolean(manifest.nextFileId || onlineNext);
  const playNextEpisode = useEventCallback(() => {
    save(false, true);
    // Prefer the online episode when the local next file skips a gap.
    if (onlineNext) {
      onNextOnline?.();
      return;
    }
    if (manifest.nextFileId) next(manifest.nextFileId);
  });
  // While the credits roll the next-episode countdown already runs, Netflix
  // style; "Watch credits" cancels it and keeps playing.
  const creditsPhase =
    !ended &&
    activeSkip?.[0] === "outro" &&
    scrub == null &&
    status !== "loading";
  const canAutoNext = hasNextEpisode && (sleep.choice === "off" || !onlineNext);
  const creditsPills =
    creditsPhase &&
    preferences.autoNext &&
    sleep.choice !== "end" &&
    !cast.active &&
    canAutoNext &&
    !autoNextCancelled;
  const [previousCreditsPhase, setPreviousCreditsPhase] = useState(creditsPhase);
  if (previousCreditsPhase !== creditsPhase) {
    setPreviousCreditsPhase(creditsPhase);
    if (creditsPhase) setCountdown(10);
  }
  useEffect(() => {
    if (
      (!ended && !creditsPhase) ||
      !preferences.autoNext ||
      autoNextCancelled ||
      sleep.choice === "end" ||
      cast.active ||
      !canAutoNext
    )
      return;
    const timer = setTimeout(() => {
      if (countdown <= 1) playNextEpisode();
      else setCountdown((n) => n - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [
    ended,
    creditsPhase,
    preferences.autoNext,
    autoNextCancelled,
    sleep.choice,
    cast.active,
    canAutoNext,
    countdown,
    playNextEpisode,
  ]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        endBoost();
        save(false, true);
        // Expo handles background pausing natively. Pausing here races Android's
        // home-gesture PiP transition, whose start callback can arrive later.
        // Unless background play is on, playback stops when the native view
        // is not entering PiP (for example when the device locks).
      } else reveal();
    });
    return () => sub.remove();
  }, [player, save, reveal, endBoost]);
  const exit = useEventCallback(() => {
    save(false, true);
    player.pause();
    back();
  });
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (lockedRef.current) {
        unlockScreen();
        return true;
      }
      if (speedPanel) {
        setSpeedPanel(false);
        return true;
      }
      if (audioPanel) {
        setAudioPanel(false);
        return true;
      }
      if (menu) {
        setMenu(null);
        return true;
      }
      exit();
      return true;
    });
    return () => sub.remove();
  }, [menu, speedPanel, audioPanel, exit, lockedRef, unlockScreen, setAudioPanel, setSpeedPanel, setMenu]);
  const togglePlay = () => {
    sleepPaused.current = false;
    reveal();
    if (ended) seek(0);
    if (casting.current) cast.command(playing ? "pause" : "play");
    else if (player.playing) player.pause();
    else player.play();
  };
  const previewTime = scrub ?? position;
  const chapters = React.useMemo(
    () => [...(manifest.chapters ?? [])].sort((a, b) => a.start - b.start),
    [manifest.chapters],
  );
  const scrubChapter = React.useMemo(() => {
    if (scrub == null || chapters.length === 0) return null;
    let current = null;
    for (const chapter of chapters) {
      if (chapter.start <= scrub) current = chapter;
      else break;
    }
    return current;
  }, [scrub, chapters]);

  const show =
    !resume && (visible || !!menu || speedPanel || audioPanel || ended || !!error);
  const openingVideo = shouldShowPlayerLoading(
    status,
    hasLoaded,
    scrub != null,
  );
  // Track geometry of TimelineBar (row inset 24 + 52px labels + 12px gaps) so
  // the scrub preview can track the thumb position.
  const trackWidth = Math.max(60, win.width - 176);
  const scrubRatio = duration
    ? Math.min(1, Math.max(0, (scrub ?? 0) / duration))
    : 0;
  const chromeTitle = playbackChromeTitle(manifest);

  useEffect(() => {
    if (hasLoaded) {
      chromeIn.setValue(0);
      Animated.timing(chromeIn, {
        toValue: 1,
        duration: reduceMotion ? 0 : 220,
        easing: easings.out,
        useNativeDriver: true,
      }).start();
    }
  }, [hasLoaded, reduceMotion, chromeIn]);
  const videoViewProps = {
    ref: video,
    player,
    surfaceType: "textureView" as const,
    fullscreenOptions: { enable: false },
    allowsPictureInPicture: true,
    // Arm the system home gesture only for active playback. Keeping this false
    // while paused or finished prevents the app shrinking into an idle PiP.
    startsPictureInPictureAutomatically:
      playing && hasLoaded && !ended && isPictureInPictureSupported(),
    onPictureInPictureStart: () => {
      pip.current = true;
    },
    onPictureInPictureStop: () => {
      pip.current = false;
      reveal();
      // Expanding the PiP window brings the app back and should keep playing.
      // Closing (swiping away) the window leaves the app backgrounded; give
      // the activity a moment to become active, then end the session.
      if (pipStopTimer.current) clearTimeout(pipStopTimer.current);
      pipStopTimer.current = setTimeout(() => {
        pipStopTimer.current = null;
        if (!mounted.current || AppState.currentState === "active") return;
        save(false, true);
        player.pause();
      }, 500);
    },
    contentFit: fitMode,
    subtitleFontSize: preferences.subtitleSize,
  };
  return (
    <View className="flex-1 bg-black">
      <StatusBar hidden barStyle="light-content" />
      <GestureDetector gesture={videoGestures}>
      <View collapsable={false} className="absolute inset-0">
        <Reanimated.View
          style={[StyleSheet.absoluteFill, zoomStyle]}
        >
          <VideoView
            {...videoViewProps}
            nativeControls={false}
            style={StyleSheet.absoluteFill}
          />
        </Reanimated.View>
        <Reanimated.View
          pointerEvents="none"
          className="absolute inset-0 bg-black"
          style={brightnessStyle}
        />
        {openingVideo && !resume && <PlayerLoading />}
        {(optimizing || (choice.uri && visible)) && (
          <OptimizedBadge top={Math.max(insets.top, 10) + 36} preparing={optimizing} />
        )}
        <FitToast label={fitToast} opacity={toastOpacity} scale={toastScale} />
        <View className="absolute inset-0" collapsable={false}>
          <Pressable
            accessible={false}
            focusable={false}
            onLayout={(event) => {
              setViewportWidth(event.nativeEvent.layout.width);
            }}
            onPress={onTap}
            onLongPress={beginHold}
            delayLongPress={HOLD_TO_BOOST_MS}
            onPressOut={finishHold}
            className="absolute inset-0"
          />
        </View>
        {seekNotice && !locked && (
          <SeekSideOverlay
            key={seekNotice.id}
            seconds={seekNotice.seconds}
          />
        )}
        {boosting && <BoostBadge />}
        {locked && (
          <LockedOverlay unlockHint={unlockHint} onShowHint={showUnlockHint} onUnlock={unlockScreen} />
        )}
        {!!text && (
          <SubtitleText text={text} vertical={subVertical} chromeVisible={show} fontSize={preferences.subtitleSize} />
        )}
      </View>
      </GestureDetector>
      {show && !locked && (
        <Animated.View
          className="absolute inset-0"
          pointerEvents="box-none"
          style={{ opacity: chromeIn }}
          onTouchStart={() => { touchControls(); }}
          onTouchEnd={() => { touchControls(); }}
        >
          <LinearGradient pointerEvents="none" colors={["transparent", "rgba(0,0,0,0.88)"]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 170 }} />
          {!openingVideo && !ended && !creditsPills && (
            <TimelineBar
              duration={duration}
              value={previewTime}
              buffered={bufferedPosition}
              scrubbing={scrub != null}
              chapters={chapters}
              seekStep={preferences.seekSeconds}
              bottom={Math.max(insets.bottom, 8) + 52}
              onScrub={(target, cancelling) => {
                reveal();
                setScrub(target);
                setScrubCancelling(cancelling);
              }}
              onCommit={(target) => {
                setScrubCancelling(false);
                seek(target);
              }}
              onCancel={() => {
                setScrub(null);
                setScrubCancelling(false);
                reveal();
              }}
            />
          )}
          {!openingVideo && scrub != null && !ended && !creditsPills && (
            <ScrubPreview
              left={Math.max(106, Math.min(win.width - 106, 24 + 52 + 12 + scrubRatio * trackWidth))}
              bottom={Math.max(insets.bottom, 8) + 100}
              showThumbnail={!externalSource && !cast.active}
              player={player}
              time={scrub}
              manifest={manifest}
              cancelling={scrubCancelling}
              chapterLabel={scrubChapter?.label}
            />
          )}
          {!openingVideo && !ended && !creditsPills && (
            <BottomToolbar
              speed={preferences.playbackRate}
              bottom={Math.max(insets.bottom, 8) + 10}
              onSpeed={() => setSpeedPanel(true)}
              onLock={lockScreen}
              showEpisodes={isTvShow && sortedEpisodes.length > 0}
              onEpisodes={() => setMenu("episodes")}
              onAudioSubtitles={() => setAudioPanel(true)}
              showNext={hasNextEpisode}
              onNext={playNextEpisode}
            />
          )}
          {!openingVideo && !ended && (
            <PlaybackTitle top={Math.max(insets.top, 10) + 10} title={chromeTitle} />
          )}
          <PlaybackCornerControls
            insets={insets}
            onClose={exit}
            fitMode={fitMode}
            onCycleFit={() => {
              const modes = ["contain", "cover", "fill"] as const;
              const mode = modes[(modes.indexOf(fitMode) + 1) % modes.length]!;
              applyFit(mode, 1);
              showFitToast(mode === "contain" ? "Best fit" : mode === "cover" ? "Crop" : "Stretch");
            }}
            onPictureInPicture={isPictureInPictureSupported() ? () => {
              void video.current?.startPictureInPicture().catch(() => setMessage("Picture in picture is unavailable on this device."));
            } : null}
            menu={menu}
            onSettings={() => setMenu("settings")}
          />
          <PlaybackTransport
            inactive={openingVideo || ended}
            playing={playing}
            seekSeconds={preferences.seekSeconds}
            onSeek={seekWithFeedback}
            onTogglePlay={togglePlay}
          />
          {!openingVideo && !ended && (
            <PlayerGestureHud
              brightness={brightnessValue}
              volume={volumeValue}
              adjusting={adjusting}
            />
          )}
          {(!!error || choice.path === "unsupported") && (
            <View
              className="absolute left-16 right-16 items-center"
              style={{ top: Math.max(insets.top, 10) + 56 }}
              pointerEvents="box-none"
            >
              <Notice
                message={error || manifest.reason}
                retry={() =>
                  setChoice((old) => sourceAt(old, currentPosition.current))
                }
              />
            </View>
          )}
          {!!message && (
            <View
              className="absolute left-16 right-16 items-center"
              style={{ bottom: Math.max(insets.bottom, 10) + 116 }}
              pointerEvents="none"
            >
              <Text className="text-center text-[13px] text-white/85">
                {message}
              </Text>
            </View>
          )}
        </Animated.View>
      )}
      {(ended || creditsPills) && (
        <PlaybackEndActions
          insets={insets}
          ended={ended}
          hasNextEpisode={hasNextEpisode}
          autoNextArmed={preferences.autoNext && !autoNextCancelled}
          countdown={countdown}
          onReplay={() => seek(0)}
          onCancelAutoNext={() => setAutoNextCancelled(true)}
          onNext={playNextEpisode}
        />
      )}
      {!locked &&
        activeSkip &&
        !creditsPills &&
        scrub == null &&
        status !== "loading" &&
        !resume &&
        !menu &&
        !speedPanel &&
        !audioPanel &&
        !ended && (
          <SkipSegmentButton insets={insets} label={skipLabel} onPress={() => seek(activeSkip[1]!.end)} />
        )}
      {resume && <ResumePrompt resumeAt={initialResume} onStart={startPlayback} />}
      <PlayerDrawer
        menu={menu}
        sleep={sleep}
        extraActions={[
          ...(addExternalToLibrary ? [{ label: "Add to library", onPress: addExternalToLibrary }] : []),
          ...(cast.available && !optimizing ? [cast.active
            ? { label: "Stop casting", onPress: () => cast.command("stop") }
            : { label: "Cast to TV", onPress: () => {
              if (isServerId(manifest.fileId)) {
                setMessage("Casting a Flux Server title is not supported yet.");
                return;
              }
              try {
                cast.start(externalSource ?? api.stream(manifest.fileId), manifest.title ?? "Flux", currentPosition.current);
              } catch {
                setMessage("This video couldn’t be opened for casting.");
              }
            } }] : []),
        ]}
        setMenu={setMenu}
        sortedEpisodes={sortedEpisodes}
        reveal={reveal}
        insets={insets}
        manifest={manifest}
        next={next}
        quality={
          serverQualities.length > 1
            ? {
                options: serverQualities,
                selected: choice.quality ?? "original",
                choose: chooseQuality,
              }
            : undefined
        }
        subtitles={{ position: subVertical, setPosition: setSubVertical }}
        setPlaybackRate={(rate) => {
          updateNativePlayer(player, "playbackRate", rate);
          updatePreferences({ playbackRate: rate });
        }}
      />
      <SpeedPanel
        visible={speedPanel && !locked}
        rate={preferences.playbackRate}
        onClose={() => setSpeedPanel(false)}
        onSelect={(rate) => {
          updateNativePlayer(player, "playbackRate", rate);
          updatePreferences({ playbackRate: rate });
          setSpeedPanel(false);
          showFitToast(`${rate}× speed`);
        }}
      />
      <PlaybackTrackPanels
        player={player}
        manifest={manifest}
        setManifest={setManifest}
        external={Boolean(externalSource)}
        tracks={tracks}
        visible={audioPanel && !locked}
        closeAudioPanel={() => setAudioPanel(false)}
        setMessage={setMessage}
      />
    </View>
  );
}
