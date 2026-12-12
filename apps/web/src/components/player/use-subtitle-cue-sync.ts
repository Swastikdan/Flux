/// Keeps loaded subtitle cues aligned with the media element's timeline (live
/// conversions restart the element clock at the seek point) plus the
/// viewer's Sync Offset.
import { useCallback, useEffect, type RefObject } from "react";
import type { SubtitleTrack } from "@/client";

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
