/// Turns on the viewer's preferred subtitle language (or the file's default
/// track) once the media element has loaded its text tracks.
import { useEffect, type RefObject } from "react";
import type { SubtitleTrack } from "@/client";
import type { PlaybackPreferences } from "@/lib/playback-preferences";

export function usePreferredSubtitle({
  videoRef,
  playbackPreferences,
  streamUrl,
  tracks,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  playbackPreferences: PlaybackPreferences;
  streamUrl: string | null;
  tracks: (SubtitleTrack & { isDefault?: boolean })[];
}) {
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
        const defaultElement = [
          ...video.querySelectorAll<HTMLTrackElement>(
            "track[kind='subtitles'], track[kind='captions']",
          ),
        ].find((element) =>
          tracks.some(
            (track) =>
              track.isDefault &&
              (track.title === element.label || track.language === element.srclang),
          ),
        );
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
}
