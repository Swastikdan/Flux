/// Skip-intro/recap/credits markers and next-episode advancing for the
/// browser player, with intelligent per-series behavior learning and countdown.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { useNavigate } from "@tanstack/react-router";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  AUTO_SKIP_COUNTDOWN_SECONDS,
  type LearnedSkipKind,
  type SkipBehaviorAction,
  type SkipBehaviorMap,
  type SkipBehaviorState,
} from "@flux/api-client";
import { api, type Playability } from "@/client";
import { isLearnedSkipKind, segmentAt, type SkipSegmentKind } from "@/lib/skip-segments";
import {
  getLocalSkipBehavior,
  getNextSkipCount,
  recordLocalSkipBehavior,
  rememberNextSkip,
  saveLocalSkipBehavior,
} from "@/components/player/watch-helpers";

export interface AutoSkipCountdown {
  kind: LearnedSkipKind;
  end: number;
  remainingMs: number;
}

const COUNTDOWN_MS = AUTO_SKIP_COUNTDOWN_SECONDS * 1000;

export function useEpisodeNavigation({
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
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  fileId: string;
  play: UseQueryResult<Playability>;
  skipSegmentsQuery: UseQueryResult<Awaited<ReturnType<typeof api.skipSegments>>>;
  duration: number | undefined;
  navigate: ReturnType<typeof useNavigate>;
  hideBuffering: () => void;
  setPlaybackActive: Dispatch<SetStateAction<boolean>>;
  setNextDismissed: Dispatch<SetStateAction<boolean>>;
  activeSkipSegment: SkipSegmentKind | null;
  setActiveSkipSegment: Dispatch<SetStateAction<SkipSegmentKind | null>>;
  autoAdvanceRef: RefObject<boolean>;
  autoAdvanceTriggeredRef: RefObject<boolean>;
}) {
  const queryClient = useQueryClient();
  const dismissedSkipsRef = useRef<Set<SkipSegmentKind>>(new Set());
  const enteredSegmentsRef = useRef<
    Partial<Record<LearnedSkipKind, { enteredAt: number; enteredPos: number }>>
  >({});
  const [behaviorOverrides, setBehaviorOverrides] = useState<SkipBehaviorMap>({});
  const [autoSkipCountdown, setAutoSkipCountdown] = useState<AutoSkipCountdown | null>(null);

  useEffect(() => {
    dismissedSkipsRef.current.clear();
    enteredSegmentsRef.current = {};
    setBehaviorOverrides({});
    setAutoSkipCountdown(null);
  }, [fileId]);

  const seriesKey =
    skipSegmentsQuery.data?.seriesKey ?? play.data?.next?.title ?? play.data?.title ?? "";

  const behaviorFor = useCallback(
    (kind: LearnedSkipKind): SkipBehaviorState => {
      const overridden = behaviorOverrides[kind];
      if (overridden) return overridden;
      const remote = skipSegmentsQuery.data?.behavior?.[kind];
      if (remote) return remote;
      return getLocalSkipBehavior(seriesKey, kind);
    },
    [behaviorOverrides, seriesKey, skipSegmentsQuery.data?.behavior],
  );

  // Seed local fallback cache whenever the server returns learned behavior.
  useEffect(() => {
    if (!seriesKey || !skipSegmentsQuery.data?.behavior) return;
    for (const kind of ["intro", "recap"] as const) {
      const entry = skipSegmentsQuery.data.behavior[kind];
      if (entry) saveLocalSkipBehavior(seriesKey, kind, entry);
    }
  }, [seriesKey, skipSegmentsQuery.data?.behavior]);

  const activeContextRef = useRef({ fileId, seriesKey });
  activeContextRef.current = { fileId, seriesKey };

  const recordBehavior = useCallback(
    (kind: LearnedSkipKind, action: SkipBehaviorAction) => {
      const origin = { fileId, seriesKey };
      const next = recordLocalSkipBehavior(seriesKey, kind, action);
      setBehaviorOverrides((prev) => ({ ...prev, [kind]: next }));
      queryClient.setQueryData(
        ["skip-segments", fileId],
        (prev: Awaited<ReturnType<typeof api.skipSegments>> | undefined) =>
          prev ? { ...prev, behavior: { ...prev.behavior, [kind]: next } } : prev,
      );
      const numericFileId = Number(fileId);
      if (Number.isFinite(numericFileId) && numericFileId > 0) {
        void api
          .reportSkipBehavior(numericFileId, kind, action)
          .then((saved) => {
            if (origin.seriesKey) saveLocalSkipBehavior(origin.seriesKey, kind, saved);
            if (
              activeContextRef.current.fileId !== origin.fileId ||
              activeContextRef.current.seriesKey !== origin.seriesKey
            )
              return;
            setBehaviorOverrides((prev) => ({
              ...prev,
              [kind]: {
                skipCount: saved.skipCount,
                watchCount: saved.watchCount,
                autoSkip: saved.autoSkip,
              },
            }));
          })
          .catch(() => {});
      }
    },
    [fileId, queryClient, seriesKey],
  );

  const handleEnded = useCallback(() => {
    setPlaybackActive(false);
    const next = play.data?.nextFileId;
    if (!next) return;
    const series = play.data?.next?.title;
    if (series && getNextSkipCount(series) < 3) return;
    autoAdvanceRef.current = true;
    void navigate({
      to: "/watch/$fileId",
      params: { fileId: String(next) },
      replace: true,
      state: (previous) => ({ playerFromTitle: previous.playerFromTitle }),
    });
  }, [navigate, play.data?.nextFileId, play.data?.next?.title]);

  const playNextEpisode = useCallback(() => {
    const next = play.data?.nextFileId;
    if (!next) return;
    const series = play.data?.next?.title;
    if (series) rememberNextSkip(series);
    // Hide the button while the next episode loads.
    setNextDismissed(true);
    void navigate({
      to: "/watch/$fileId",
      params: { fileId: String(next) },
      replace: true,
      state: (previous) => ({ playerFromTitle: previous.playerFromTitle }),
    });
  }, [navigate, play.data?.nextFileId, play.data?.next?.title]);

  const skipSegment = useCallback(
    (kind: SkipSegmentKind) => {
      const marker = skipSegmentsQuery.data?.[kind];
      if (!marker || !videoRef.current) return;
      dismissedSkipsRef.current.add(kind);
      if (isLearnedSkipKind(kind)) {
        delete enteredSegmentsRef.current[kind];
        recordBehavior(kind, "skip");
      }
      setAutoSkipCountdown(null);
      setActiveSkipSegment(null);
      const series = play.data?.next?.title ?? play.data?.title ?? "";
      // "Skip ending" is also the natural next-episode action when one exists.
      if (kind === "outro" && play.data?.nextFileId) {
        if (series) rememberNextSkip(series);
        autoAdvanceRef.current = true;
        void navigate({
          to: "/watch/$fileId",
          params: { fileId: String(play.data.nextFileId) },
          replace: true,
          state: (previous) => ({ playerFromTitle: previous.playerFromTitle }),
        });
        return;
      }
      videoRef.current.currentTime = marker.end;
    },
    [
      navigate,
      play.data?.nextFileId,
      play.data?.next?.title,
      play.data?.title,
      recordBehavior,
      setActiveSkipSegment,
      skipSegmentsQuery.data,
      videoRef,
    ],
  );

  const skipCurrentSegment = useCallback(() => {
    const kind = autoSkipCountdown?.kind ?? activeSkipSegment;
    if (!kind) return;
    skipSegment(kind);
  }, [activeSkipSegment, autoSkipCountdown?.kind, skipSegment]);

  const watchCurrentSegment = useCallback(() => {
    const kind = autoSkipCountdown?.kind ?? activeSkipSegment;
    if (!kind) return;
    dismissedSkipsRef.current.add(kind);
    if (isLearnedSkipKind(kind)) {
      delete enteredSegmentsRef.current[kind];
      recordBehavior(kind, "watch");
    }
    setAutoSkipCountdown(null);
    setActiveSkipSegment(null);
  }, [activeSkipSegment, autoSkipCountdown?.kind, recordBehavior, setActiveSkipSegment]);

  const evaluateSegmentAt = useCallback(
    (time: number, paused: boolean) => {
      const markers = skipSegmentsQuery.data;
      const rawKind = segmentAt(markers, time);
      const skipKind = rawKind && !dismissedSkipsRef.current.has(rawKind) ? rawKind : null;
      for (const kind of ["intro", "recap"] as const) {
        if (skipKind === kind) {
          if (!enteredSegmentsRef.current[kind] && !paused) {
            enteredSegmentsRef.current[kind] = { enteredAt: performance.now(), enteredPos: time };
          }
        } else {
          const entered = enteredSegmentsRef.current[kind];
          if (entered) {
            delete enteredSegmentsRef.current[kind];
            if (
              !dismissedSkipsRef.current.has(kind) &&
              !behaviorFor(kind).autoSkip &&
              performance.now() - entered.enteredAt >= 4000 &&
              time - entered.enteredPos >= 3
            ) {
              recordBehavior(kind, "watch");
            }
          }
        }
      }
      setActiveSkipSegment(skipKind);
      if (skipKind && isLearnedSkipKind(skipKind) && behaviorFor(skipKind).autoSkip) {
        const marker = markers?.[skipKind];
        if (marker) {
          setAutoSkipCountdown((prev) =>
            prev && prev.kind === skipKind
              ? prev.end === marker.end
                ? prev
                : { ...prev, end: marker.end }
              : { kind: skipKind, end: marker.end, remainingMs: COUNTDOWN_MS },
          );
          return;
        }
      }
      setAutoSkipCountdown((prev) => (prev ? null : prev));
    },
    [behaviorFor, recordBehavior, setActiveSkipSegment, skipSegmentsQuery.data],
  );

  const handleTimeUpdate = useCallback(() => {
    hideBuffering();
    const video = videoRef.current;
    if (!video) return;
    evaluateSegmentAt(video.currentTime, video.paused);
    const markers = skipSegmentsQuery.data;
    const series = play.data?.next?.title ?? play.data?.title ?? "";
    const total = duration ?? (Number.isFinite(video.duration) ? video.duration : null);
    if (
      total &&
      play.data?.nextFileId &&
      markers?.outro &&
      video.currentTime >= markers.outro.start &&
      series &&
      getNextSkipCount(series) >= 3 &&
      !autoAdvanceTriggeredRef.current
    ) {
      autoAdvanceTriggeredRef.current = true;
      autoAdvanceRef.current = true;
      void navigate({
        to: "/watch/$fileId",
        params: { fileId: String(play.data.nextFileId) },
        replace: true,
        state: (previous) => ({ playerFromTitle: previous.playerFromTitle }),
      });
      return;
    }
  }, [
    duration,
    evaluateSegmentAt,
    hideBuffering,
    navigate,
    play.data?.nextFileId,
    play.data?.next?.title,
    play.data?.title,
    skipSegmentsQuery.data,
  ]);

  // Markers arrive asynchronously; evaluate them immediately instead of waiting
  // for the next timeupdate (which may not come while paused or buffering).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    evaluateSegmentAt(video.currentTime, video.paused);
  }, [evaluateSegmentAt, skipSegmentsQuery.data]);

  const activeAutoSkipKind = autoSkipCountdown?.kind ?? null;
  const activeAutoSkipRemainingRef = useRef<number>(0);
  useEffect(() => {
    if (!activeAutoSkipKind) return;
    activeAutoSkipRemainingRef.current = autoSkipCountdown?.remainingMs ?? 0;
    let last = performance.now();
    let fired = false;
    const timer = window.setInterval(() => {
      if (fired) return;
      const now = performance.now();
      const delta = now - last;
      last = now;
      const video = videoRef.current;
      if (!video || video.paused || video.seeking || video.readyState < 2) return;
      const nextRemaining = activeAutoSkipRemainingRef.current - delta;
      activeAutoSkipRemainingRef.current = nextRemaining;
      if (nextRemaining <= 0) {
        fired = true;
        window.clearInterval(timer);
        setAutoSkipCountdown(null);
        skipSegment(activeAutoSkipKind);
        return;
      }
      setAutoSkipCountdown((prev) =>
        prev && prev.kind === activeAutoSkipKind ? { ...prev, remainingMs: nextRemaining } : prev,
      );
    }, 50);
    return () => {
      fired = true;
      window.clearInterval(timer);
    };
  }, [activeAutoSkipKind, skipSegment, videoRef]);

  return {
    handleEnded,
    playNextEpisode,
    handleTimeUpdate,
    skipCurrentSegment,
    watchCurrentSegment,
    autoSkipCountdown,
  };
}
