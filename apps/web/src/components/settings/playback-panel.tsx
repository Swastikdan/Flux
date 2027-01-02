/// Playback defaults that follow the viewer: quality, subtitles, audio
/// language, and diagnostics sharing.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ListBox, Select } from "@heroui/react";
import { api } from "@/client";
import { queries } from "@/queries";
import {
  isPlaybackDiagnosticsEnabled,
  setPlaybackDiagnosticsEnabled,
} from "@/lib/playback-diagnostics-consent";
import {
  getPlaybackPreferences,
  savePlaybackPreferences,
  type PlaybackPreferences,
} from "@/lib/playback-preferences";
import {
  SettingsCard,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "@/components/settings/section";

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
  { value: "pt", label: "Portuguese" },
  { value: "it", label: "Italian" },
] as const;

export function PlaybackPanel({ admin }: { admin: boolean }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ ...queries.settings(), enabled: admin });
  const [prefs, setPrefs] = useState<PlaybackPreferences>(getPlaybackPreferences);
  const [diagnostics, setDiagnostics] = useState(isPlaybackDiagnosticsEnabled);
  const [saveError, setSaveError] = useState("");

  const update = (patch: Partial<PlaybackPreferences>) => {
    setPrefs(savePlaybackPreferences(patch));
  };

  const save = (patch: Record<string, unknown>) => {
    setSaveError("");
    void api
      .updateSettings(patch)
      .then(() => queryClient.invalidateQueries({ queryKey: ["settings"] }))
      .catch((caught) => {
        setSaveError(
          caught instanceof Error
            ? caught.message
            : "Could not save audio language. Try again.",
        );
      });
  };

  return (
    <SettingsPage>
      <SettingsSection title="Language" description="Used when a title offers more than one track.">
        <SettingsCard>
          <SettingsRow label="Subtitles on by default">
            <SettingsSwitch
              label="Subtitles on by default"
              isSelected={prefs.autoSubtitles}
              onChange={(selected) => update({ autoSubtitles: selected })}
            />
          </SettingsRow>
          <SettingsRow label="Subtitle language" wide>
            <LanguageSelect
              label="Subtitle language"
              value={prefs.subtitleLanguage}
              onChange={(value) => update({ subtitleLanguage: value })}
            />
          </SettingsRow>
          {admin && (
            <SettingsRow
              label="Audio language"
              description="Applies to everyone on this server."
              wide
            >
              <LanguageSelect
                label="Audio language"
                value={settings.data?.settings.preferredAudioLanguage ?? "en"}
                isDisabled={!settings.data}
                onChange={(value) => save({ preferredAudioLanguage: value })}
              />
            </SettingsRow>
          )}
        </SettingsCard>
        {saveError && <SettingsNote tone="danger">{saveError}</SettingsNote>}
      </SettingsSection>

      <SettingsSection title="Online">
        <SettingsCard>
          <SettingsRow
            label="Online player"
            description="Adds a “Watch online” button on titles using Vidy (external stream)."
          >
            <SettingsSwitch
              label="Online player"
              isSelected={prefs.online}
              onChange={(selected) => update({ online: selected })}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Diagnostics">
        <SettingsCard>
          <SettingsRow
            label="Share playback diagnostics"
            description="Sends playback errors and stalls from this device to your server."
          >
            <SettingsSwitch
              label="Share playback diagnostics"
              isSelected={diagnostics}
              onChange={(enabled) => {
                setDiagnostics(enabled);
                setPlaybackDiagnosticsEnabled(enabled);
              }}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}

function LanguageSelect({
  label,
  value,
  isDisabled,
  onChange,
}: {
  label: string;
  value: string;
  isDisabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      aria-label={label}
      selectedKey={value}
      isDisabled={isDisabled}
      onSelectionChange={(key) => onChange(String(key))}
      className="w-full"
    >
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {LANGUAGE_OPTIONS.map((option) => (
            <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
