/// Keeps loaded subtitle cues aligned with the media element's timeline (live
/// conversions restart the element clock at the seek point) plus the
/// viewer's Sync Offset.
import { useCallback, useEffect, type RefObject } from "react";
import type { SubtitleTrack } from "@/client";

// TextTrack objects may survive a source change while their cues are replaced.
const offsets = new WeakMap<TextTrackCue, number>();

function alignCues(track: TextTrack, offset: number) {
  if ((track.kind !== "subtitles" && track.kind !== "captions") || !track.cues) return;
  // Changing timestamps can reorder a live TextTrackCueList.
  for (const cue of Array.from(track.cues)) {
    const shift = offset - (offsets.get(cue) ?? 0);
    if (Math.abs(shift) < 0.001) continue;
    const start = cue.startTime + shift;
    const end = cue.endTime + shift;
    if (shift > 0) cue.endTime = end;
    cue.startTime = start;
    if (shift < 0) cue.endTime = end;
    offsets.set(cue, offset);
  }
}

export function useSubtitleCueSync({
  videoRef,
  appliedCueOffsetRef,
  subtitleOffset,
  usesLiveConversion,
  streamStart,
  tracks,
  fileId,
  streamUrl,
  mediaRetryKey,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  appliedCueOffsetRef: RefObject<number>;
  subtitleOffset: number;
  usesLiveConversion: boolean;
  streamStart: number;
  tracks: SubtitleTrack[];
  fileId: string;
  streamUrl: string | null;
  mediaRetryKey: number;
}) {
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

  useEffect(() => {
    appliedCueOffsetRef.current = desiredCueOffset;
    const video = videoRef.current;
    if (!video?.textTracks) return;
    for (const track of Array.from(video.textTracks)) alignCues(track, desiredCueOffset);
  }, [appliedCueOffsetRef, desiredCueOffset, videoRef]);

  const applyFreshTrackCues = useCallback((element: HTMLTrackElement | null) => {
    if (element?.track) alignCues(element.track, appliedCueOffsetRef.current);
  }, [appliedCueOffsetRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const trackElements = video.querySelectorAll<HTMLTrackElement>("track");
    for (const element of trackElements) applyFreshTrackCues(element);

    const onTrackLoad = (event: Event) =>
      applyFreshTrackCues(event.currentTarget as HTMLTrackElement);
    trackElements.forEach((element) => element.addEventListener("load", onTrackLoad));
    return () => {
      trackElements.forEach((element) => element.removeEventListener("load", onTrackLoad));
    };
    // Depend on the media key/remount and the track list so listeners attach
    // to the current element's <track> nodes after any reload.
  }, [applyFreshTrackCues, tracks, fileId, streamUrl, mediaRetryKey]);
}
