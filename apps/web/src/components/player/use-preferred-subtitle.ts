/// Turns on the viewer's preferred subtitle language (or the file's default
/// track) once the media element has loaded its text tracks.
import { useEffect, useRef, type RefObject } from "react";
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
  const manualStreamRef = useRef<string | null>(null);
  const applyingRef = useRef(false);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const tracksKey = tracks
    .map((track) => `${track.track}:${track.language ?? ""}:${track.isDefault ? 1 : 0}`)
    .join("|");

  useEffect(() => {
    if (!playbackPreferences.autoSubtitles || !streamUrl) return;
    const video = videoRef.current;
    if (!video) return;

    const applyPreferredSubtitle = () => {
      if (manualStreamRef.current === streamUrl) return;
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
          tracksRef.current.some(
            (track) =>
              track.isDefault &&
              (track.title === element.label || track.language === element.srclang),
          ),
        );
        if (defaultElement) selected = Array.from(textTracks).indexOf(defaultElement.track);
      }
      if (selected < 0) return;
      applyingRef.current = true;
      try {
        for (let i = 0; i < textTracks.length; i++) {
          if (textTracks[i]?.kind === "subtitles" || textTracks[i]?.kind === "captions") {
            textTracks[i]!.mode = i === selected ? "showing" : "disabled";
          }
        }
      } finally {
        applyingRef.current = false;
      }
    };

    const onTrackChange = () => {
      if (!applyingRef.current) manualStreamRef.current = streamUrl;
    };

    video.textTracks?.addEventListener?.("change", onTrackChange);
    video.addEventListener("loadedmetadata", applyPreferredSubtitle);
    video.addEventListener("loadeddata", applyPreferredSubtitle);
    applyPreferredSubtitle();
    return () => {
      video.textTracks?.removeEventListener?.("change", onTrackChange);
      video.removeEventListener("loadedmetadata", applyPreferredSubtitle);
      video.removeEventListener("loadeddata", applyPreferredSubtitle);
    };
  }, [
    playbackPreferences.autoSubtitles,
    playbackPreferences.subtitleLanguage,
    streamUrl,
    tracksKey,
    videoRef,
  ]);
}
