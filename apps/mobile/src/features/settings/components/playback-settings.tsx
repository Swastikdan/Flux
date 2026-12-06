/**
 * The Playback settings page: seeking, preferred audio/subtitle languages and
 * playback behavior for local media, plus online playback and download links.
 */

import { useRouter } from "expo-router";
import { useClient } from "@/core/client/client-provider";
import { useMovy } from "@/features/movy/movy-provider";
import type { SettingsActions } from "@/features/settings/lib/settings-actions";
import {
  languageIdentity,
  mediaLanguageName,
  mediaLanguageOptions,
} from "@/shared/lib/media-language";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { Download } from "@/shared/ui/icons";
import { ToggleSwitch } from "@/shared/ui/toggle-switch";
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from "@/features/settings/components/settings-row";

export function PlaybackSettings({ setPicker }: Pick<SettingsActions, "setPicker">) {
  const showDialog = useAppDialog();
  const { push } = useRouter();
  const { preferences, updatePreferences } = useClient();
  const movy = useMovy();
  const movyAccountsLabel = movy.accounts.length
    ? `${movy.accounts.length} ${movy.accounts.length === 1 ? "account" : "accounts"}`
    : undefined;
  const hasLocal = preferences.mode !== "online";
  const hasOnline = preferences.mode !== "local";
  const chooseTrackLanguage = (
    key: "audioLanguage" | "subtitleLanguage",
    title: string,
    defaultLabel: string,
  ) => {
    const savedLanguage = preferences[key];
    const value = languageIdentity(savedLanguage) ?? savedLanguage;
    const options: [string, string][] = [["", defaultLabel], ...mediaLanguageOptions];
    if (value && !options.some(([code]) => code === value)) {
      options.splice(1, 0, [value, mediaLanguageName(value) ?? value]);
    }
    setPicker({
      title,
      value,
      options,
      onSelect: (language) => updatePreferences({ [key]: language }),
    });
  };
  return (
    <>
      {hasLocal && <>
      <SettingsSectionLabel>Seeking</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="Skip forward & backward"
          value={`${preferences.seekSeconds} seconds`}
          onPress={() =>
            showDialog(
              "Seek duration",
              "Choose the interval for both directions and double taps.",
              [
                ...([5, 10, 15, 20, 30, 60] as const).map((value) => ({
                  text: `${value} seconds`,
                  selected: preferences.seekSeconds === value,
                  onPress: () =>
                    updatePreferences({ seekSeconds: value }),
                })),
              ],
            )
          }
        />
      </SettingsGroup>
      <SettingsSectionLabel>Audio and subtitles</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          navigation
          title="Preferred audio language"
          value={mediaLanguageName(preferences.audioLanguage) || preferences.audioLanguage || "File default"}
          onPress={() => chooseTrackLanguage("audioLanguage", "Preferred audio language", "File default")}
        />
        <SettingsRow
          title="Automatic subtitles"
        >
          <ToggleSwitch
            value={preferences.autoSubtitles}
            onValueChange={(v) => updatePreferences({ autoSubtitles: v })}
            accessibilityLabel="Automatic subtitles"
          />
        </SettingsRow>
        <SettingsRow
          navigation
          title="Preferred subtitle language"
          value={mediaLanguageName(preferences.subtitleLanguage) || preferences.subtitleLanguage || "File default"}
          onPress={() => chooseTrackLanguage("subtitleLanguage", "Preferred subtitle language", "File default")}
        />
      </SettingsGroup>
      <SettingsSectionLabel>Playback behavior</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="Automatically skip marked sections"
        >
          <ToggleSwitch
            value={preferences.autoSkip}
            onValueChange={(v) => updatePreferences({ autoSkip: v })}
            accessibilityLabel="Automatically skip marked sections"
          />
        </SettingsRow>
        <SettingsRow
          title="Background play"
        >
          <ToggleSwitch
            value={preferences.backgroundPlay}
            onValueChange={(v) => updatePreferences({ backgroundPlay: v })}
            accessibilityLabel="Background play"
          />
        </SettingsRow>
        <SettingsRow
          title="Play next episode"
        >
          <ToggleSwitch
            value={preferences.autoNext}
            onValueChange={(v) => updatePreferences({ autoNext: v })}
          />
        </SettingsRow>
      </SettingsGroup>
      </>}
      {hasOnline && <>
      <SettingsSectionLabel>Online playback</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="Autoplay online"
        >
          <ToggleSwitch
            value={preferences.onlineAutoplay}
            onValueChange={(v) =>
              updatePreferences({ onlineAutoplay: v })
            }
            accessibilityLabel="Autoplay online"
          />
        </SettingsRow>
        <SettingsRow
          title="Online episode picker"
        >
          <ToggleSwitch
            value={preferences.onlineEpisodeSelector}
            onValueChange={(v) =>
              updatePreferences({ onlineEpisodeSelector: v })
            }
            accessibilityLabel="Online episode picker"
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsSectionLabel>Downloads</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          navigation
          title="Online downloads"
          icon={Download}
          onPress={() => push("/settings/downloads")}
        />
        <SettingsRow
          navigation
          title="Download accounts"
          value={movyAccountsLabel}
          onPress={() => push("/settings/download-accounts")}
        />
      </SettingsGroup>
      </>}
    </>
  );
}
