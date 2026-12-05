/**
 * The Metadata & markers page: TMDB language/region/poster size, metadata
 * refresh and cache tools, and community skip-marker settings.
 */

import { useState } from "react";
import { useClient } from "@/core/client/client-provider";
import {
  bundledMetadata,
  localLibrary,
  localRuntime,
} from "@/core/library/local-runtime";
import type { SettingsActions } from "@/features/settings/lib/settings-actions";
import { useOnline } from "@/shared/hooks/use-online";
import { ToggleSwitch } from "@/shared/ui/toggle-switch";
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from "@/features/settings/components/settings-row";

const languages: [string, string][] = [
  ["en-US", "English (US)"],
  ["en-GB", "English (UK)"],
  ["hi-IN", "Hindi (India)"],
  ["ja-JP", "Japanese"],
  ["ko-KR", "Korean"],
  ["fr-FR", "French"],
  ["es-ES", "Spanish"],
];
const regions: [string, string][] = [
  ["US", "United States"],
  ["IN", "India"],
  ["GB", "United Kingdom"],
  ["CA", "Canada"],
  ["AU", "Australia"],
  ["JP", "Japan"],
];
const sizes: [string, string][] = [
  ["w342", "342 px wide"],
  ["w500", "500 px wide"],
  ["w780", "780 px wide"],
  ["original", "Original size"],
];
const label = (options: [string, string][], value: string) =>
  options.find((o) => o[0] === value)?.[1] || value;

export function MetadataSettings({
  busy,
  action,
  activeAction,
  setMessage,
  setPicker,
}: SettingsActions) {
  const online = useOnline();
  const { api } = useClient();
  const [markerStatus, setMarkerStatus] = useState("");
  const [refreshingMarkers, setRefreshingMarkers] = useState(false);
  const metadata = localLibrary.metadataSettings;
  const { markerCount } = api.libraryStatus();
  const choose = (
    key: "language" | "region" | "posterSize",
    title: string,
    options: [string, string][],
  ) => setPicker({
    title,
    description: key === "posterSize" ? "Larger posters use more device storage." : undefined,
    value: metadata[key],
    options,
    onSelect: (value) => void action(() =>
      localLibrary.updateMetadataSettings({ [key]: value }),
    ),
  });
  return (
    <>
      <SettingsSectionLabel>TMDB metadata</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="TMDB connection"
          subtitle={
            bundledMetadata
              ? "Bundled with this app"
              : "Unavailable in this build"
          }
        />
        <SettingsRow
          navigation
          title="Metadata language"
          subtitle={label(languages, metadata.language)}
          onPress={
            busy
              ? undefined
              : () => choose("language", "Metadata language", languages)
          }
        />
        <SettingsRow
          navigation
          title="Region"
          subtitle={label(regions, metadata.region)}
          onPress={
            busy ? undefined : () => choose("region", "Region", regions)
          }
        />
        <SettingsRow
          navigation
          title="Poster image size"
          subtitle={label(sizes, metadata.posterSize)}
          onPress={
            busy
              ? undefined
              : () => choose("posterSize", "Poster image size", sizes)
          }
        />
        <SettingsRow
          title={
            activeAction === "metadata"
              ? "Refreshing metadata & artwork…"
              : "Refresh metadata & artwork"
          }
          subtitle={online ? "Apply language, region and poster size to saved titles" : "Connect to the internet to refresh metadata"}
          onPress={
            !online || busy || localLibrary.scanning
              ? undefined
              : () =>
                  void action(async () => {
                    await localRuntime.refreshMetadata();
                    setMessage(
                      "Metadata refreshed. Check Library report for any titles needing attention.",
                    );
                  }, "metadata")
          }
        />
        <SettingsRow
          title="Clear TMDB response cache"
          subtitle="Keep your library, artwork and watch progress"
          onPress={
            busy
              ? undefined
              : () => {
                  localRuntime.clearMetadataCache();
                  setMessage("TMDB response cache cleared.");
                }
          }
        />
        <SettingsRow
          title="Test TMDB connection"
          onPress={
            !online || busy
              ? undefined
              : () =>
                  void action(async () => {
                    await localRuntime.testMetadata();
                    setMessage("Connected to TMDB.");
                  })
          }
        />
      </SettingsGroup>
      <SettingsSectionLabel>Intro, recap & credits</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="Community skip markers"
          subtitle="Save intro, recap and credit timings from IntroDB for offline playback"
        >
          <ToggleSwitch
            accessibilityLabel="Enable community skip markers"
            value={metadata.markersEnabled}
            disabled={busy}
            onValueChange={(v) =>
              void action(() =>
                localLibrary.updateMetadataSettings({
                  markersEnabled: v,
                }),
              )
            }
          />
        </SettingsRow>
        <SettingsRow
          title={
            refreshingMarkers
              ? "Refreshing markers…"
              : "Refresh markers now"
          }
          subtitle={
            markerStatus || (online ? `${markerCount} files have saved markers` : "Connect to the internet to refresh markers")
          }
          onPress={
            !online || busy || !metadata.markersEnabled
              ? undefined
              : () =>
                  void action(async () => {
                    setRefreshingMarkers(true);
                    setMarkerStatus("Updating…");
                    try {
                      const result = await localLibrary.refreshMarkers();
                      setMarkerStatus(
                        `Checked ${result.checked} titles; found markers for ${result.found}.`,
                      );
                    } catch (error) {
                      setMarkerStatus(
                        error instanceof Error
                          ? error.message
                          : String(error),
                      );
                    } finally {
                      setRefreshingMarkers(false);
                    }
                  })
          }
        />
      </SettingsGroup>
    </>
  );
}
