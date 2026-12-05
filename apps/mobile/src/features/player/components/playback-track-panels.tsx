import type { VideoPlayer } from "expo-video";
import { useState, type Dispatch, type SetStateAction } from "react";
import { useClient } from "@/core/client/client-provider";
import type { Playability } from "@/core/library/catalog-api";
import type { usePlaybackTracks } from "@/features/player/hooks/use-playback-tracks";
import { AudioPanel } from "@/features/player/components/audio-panel";
import { SubtitleSearch } from "@/features/player/components/subtitle-search";

/** Track selection and subtitle imports for the current playback session. */
export function PlaybackTrackPanels({
  player,
  manifest,
  setManifest,
  external,
  tracks,
  visible,
  closeAudioPanel,
  setMessage,
}: {
  player: VideoPlayer;
  manifest: Playability;
  setManifest: Dispatch<SetStateAction<Playability>>;
  external: boolean;
  tracks: ReturnType<typeof usePlaybackTracks>;
  visible: boolean;
  closeAudioPanel: () => void;
  setMessage: (message: string) => void;
}) {
  const { preferences, runtime } = useClient();
  const [subtitleSearch, setSubtitleSearch] = useState(false);
  const canPickSubtitle = !external && Boolean(runtime.pickSubtitle);
  const canSearchSubtitles = !external && Boolean(runtime.saveSubtitle);
  return (
    <>
      <AudioPanel
        visible={visible}
        onClose={closeAudioPanel}
        player={player}
        nativeAudio={tracks.nativeAudio}
        subtitle={tracks.subtitle}
        serverTracks={manifest.tracks}
        nativeSubtitles={tracks.nativeSubtitles}
        canAddSubtitleFile={canPickSubtitle}
        onSearchSubtitles={canSearchSubtitles ? () => {
          closeAudioPanel();
          setSubtitleSearch(true);
        } : undefined}
        canRememberShow={Boolean(tracks.showKey)}
        showOverrideLabel={tracks.showOverrideLabel}
        onClearShowOverride={() => {
          tracks.clearShowOverride();
          closeAudioPanel();
        }}
        onPickAudio={(track, remember) => {
          tracks.pickAudio(track, remember);
          closeAudioPanel();
        }}
        onPickSubtitle={(value, remember) => {
          tracks.pickSubtitleTrack(value, remember);
          closeAudioPanel();
        }}
        onAddSubtitleFile={() => {
          void runtime.pickSubtitle?.(manifest.fileId)
            .then((track) => {
              if (!track) return;
              setManifest((current) => ({
                ...current,
                tracks: [
                  ...(current.tracks || []).filter(
                    (t) => t.track !== track.track,
                  ),
                  track,
                ],
              }));
              tracks.pickSubtitle(track.track);
              closeAudioPanel();
            })
            .catch(() =>
              setMessage(
                "Could not add this subtitle file. Choose an SRT or VTT file.",
              ),
            );
        }}
      />
      {subtitleSearch && runtime.saveSubtitle ? (
        <SubtitleSearch
          file={manifest}
          language={tracks.showTracks?.subtitleLanguage || preferences.subtitleLanguage}
          close={() => setSubtitleSearch(false)}
          save={async (result, content) => {
            const track = await runtime.saveSubtitle!(manifest.fileId, result.name, result.language, content);
            setManifest((current) => ({ ...current, tracks: [...(current.tracks ?? []), track] }));
            tracks.pickSubtitle(track.track);
            setSubtitleSearch(false);
          }}
        />
      ) : null}
    </>
  );
}
