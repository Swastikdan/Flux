/// Skip-intro/recap/credits markers and next-episode advancing for the
/// browser player, with per-series memory that makes repeated skips automatic.
import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { useNavigate } from "@tanstack/react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import { api, type Playability } from "@/client";
import { segmentAt, type SkipSegmentKind } from "@/lib/skip-segments";
import { getNextSkipCount, rememberNextSkip, rememberSegmentSkip, segmentSkipCount } from "@/components/player/watch-helpers";

export function useEpisodeNavigation({
  videoRef,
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

  return { handleEnded, playNextEpisode, handleTimeUpdate, skipCurrentSegment };
}
