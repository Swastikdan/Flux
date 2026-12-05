/**
 * Audio and subtitle selection for local playback, including the per-show
 * language override ("remember for this show") stored in preferences.
 * Wraps `usePlayerSubtitles` so the show's subtitle language seeds it.
 */
import type { AudioTrack, VideoPlayer } from "expo-video";
import { useRef, useState } from "react";
import { useClient } from "@/core/client/client-provider";
import type { ShowTrackPreferences } from "@/core/client/preferences";
import type { Playability } from "@/core/library/catalog-api";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import { findLanguageTrack, languageTag, mediaLanguageName } from "@/shared/lib/media-language";
import { updateNativePlayer } from "@/features/player/lib/native-player";
import { usePlayerSubtitles } from "@/features/player/hooks/use-player-subtitles";

export function usePlaybackTracks({
  initial,
  manifest,
  player,
  position,
  setMessage,
}: {
  /** The opening manifest; its show decides which override applies. */
  initial: Playability;
  manifest: Playability;
  player: VideoPlayer;
  position: number;
  setMessage: (message: string) => void;
}) {
  const { preferences, updatePreferences } = useClient();
  const showKey =
    initial.mediaType === "tv" && initial.parentItemId != null
      ? `local-${initial.parentItemId}`
      : null;
  const showTracks = showKey ? preferences.showTrackPreferences[showKey] : undefined;
  const [nativeAudio, setNativeAudio] = useState<AudioTrack[]>([]);
  const sessionAudio = useRef<AudioTrack | null>(null);
  const subtitles = usePlayerSubtitles({
    manifest,
    player,
    position,
    onError: setMessage,
    showLanguage: showTracks?.subtitleLanguage,
  });
  const { pickSubtitle, resetSubtitle, nativeSubtitles } = subtitles;
  /** Pick the session's manual track, else the show or app language. */
  const loadAudioTracks = useEventCallback((tracks: AudioTrack[]) => {
    setNativeAudio(tracks);
    const manual = sessionAudio.current;
    const selected =
      (manual && tracks.find((track) => track.id === manual.id)) ||
      findLanguageTrack(tracks, showTracks?.audioLanguage, preferences.audioLanguage);
    if (selected) updateNativePlayer(player, "audioTrack", selected);
  });
  const updateShowTracks = (override?: ShowTrackPreferences) => {
    if (!showKey) return;
    const next = { ...preferences.showTrackPreferences };
    if (override) next[showKey] = override;
    else delete next[showKey];
    updatePreferences({ showTrackPreferences: next });
  };
  const showOverrideLabel = showTracks && [
    showTracks.audioLanguage && `Audio · ${mediaLanguageName(showTracks.audioLanguage) ?? showTracks.audioLanguage}`,
    showTracks.subtitleLanguage === null
      ? "Subtitles off"
      : showTracks.subtitleLanguage && `Subtitles · ${mediaLanguageName(showTracks.subtitleLanguage) ?? showTracks.subtitleLanguage}`,
  ].filter(Boolean).join("  /  ");
  /** Forget the show override and fall back to the app languages. */
  const clearShowOverride = () => {
    updateShowTracks();
    sessionAudio.current = null;
    const track = findLanguageTrack(nativeAudio, preferences.audioLanguage) ??
      nativeAudio.find((entry) => entry.isDefault) ??
      nativeAudio[0];
    if (track) updateNativePlayer(player, "audioTrack", track);
    resetSubtitle();
  };
  const pickAudio = (track: AudioTrack, remember: boolean) => {
    sessionAudio.current = track;
    updateNativePlayer(player, "audioTrack", track);
    if (remember) {
      const audioLanguage = languageTag(track.language);
      if (audioLanguage) updateShowTracks({ ...showTracks, audioLanguage });
      else setMessage("This audio track has no language to save for the show.");
    }
  };
  const pickSubtitleTrack = (value: string | null, remember: boolean) => {
    pickSubtitle(value);
    if (remember) {
      const track = value?.startsWith("native:")
        ? nativeSubtitles.find((entry) => `native:${entry.id}` === value)
        : manifest.tracks?.find((entry) => entry.track === value);
      const subtitleLanguage = value === null ? null : languageTag(track?.language);
      if (subtitleLanguage !== undefined) updateShowTracks({ ...showTracks, subtitleLanguage });
      else setMessage("This subtitle track has no language to save for the show.");
    }
  };

  return {
    ...subtitles,
    showKey,
    showTracks,
    nativeAudio,
    loadAudioTracks,
    showOverrideLabel,
    clearShowOverride,
    pickAudio,
    pickSubtitleTrack,
  };
}
