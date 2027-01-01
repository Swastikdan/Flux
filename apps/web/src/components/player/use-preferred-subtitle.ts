/// Turns on the viewer's preferred subtitle language (or the file's default
/// track) once the media element has loaded its text tracks.
import { useEffect, useRef, type RefObject } from "react";
import { languageIdentity } from "@flux/media-text";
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
      const preferred = languageIdentity(playbackPreferences.subtitleLanguage);
      let selected = -1;
      for (let i = 0; i < textTracks.length; i++) {
        const language = languageIdentity(textTracks[i]?.language);
        const kind = textTracks[i]?.kind;
        if (
          (kind === "subtitles" || kind === "captions") &&
          preferred &&
          language === preferred &&
          selected < 0
        )
          selected = i;
      }
      if (selected < 0) {
        const defaultElement = video.querySelector<HTMLTrackElement>(
          "track[kind='subtitles'][default], track[kind='captions'][default]",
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
