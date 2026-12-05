/**
 * The Settings root page: theme and watching mode, server and library
 * source, family/sync/hidden entries, library tools, playback, app updates
 * and licenses.
 */

import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import { modeLabels } from "@/core/client/preferences";
import { familyLevelLabels } from "@/core/content/audience";
import { useHiddenTitles } from "@/core/content/hidden-titles";
import { localLibrary } from "@/core/library/local-runtime";
import { serverLabel } from "@/core/server/server-client";
import { useServer } from "@/core/server/server-provider";
import { useAppUpdates } from "@/features/settings/hooks/use-app-updates";
import type { SettingsActions } from "@/features/settings/lib/settings-actions";
import { fetchMobilePolicy } from "@/features/settings/lib/mobile-update-manifest";
import { useSyncSnapshot } from "@/features/sync/sync-screen";
import { useOnline } from "@/shared/hooks/use-online";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import {
  Download,
  EyeOff,
  Film,
  Folder,
  Gauge,
  HardDrive,
  Library,
  ListVideo,
  Lock,
  RefreshCw,
  Tv,
} from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/notice";
import { LATEST_RELEASE_URL } from "@/features/settings/components/app-updates";
import { AppearanceModeSelector } from "@/features/settings/components/appearance-mode-selector";
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from "@/features/settings/components/settings-row";

export function SettingsOverview({ busy, action, setPicker }: SettingsActions) {
  const colors = useColors();
  const online = useOnline();
  const { navigate, push } = useRouter();
  const { api, preferences, updatePreferences } = useClient();
  const fluxServer = useServer();
  const { hidden } = useHiddenTitles();
  const syncState = useSyncSnapshot();
  const serverValue =
    fluxServer.status === "connected" && fluxServer.session
      ? serverLabel(fluxServer.session)
      : fluxServer.status === "offline"
        ? "Offline"
        : fluxServer.status === "revoked"
          ? "Sign in again"
          : fluxServer.status === "loading"
            ? "Checking…"
            : "Not connected";
  const hasLocal = preferences.mode !== "online";
  const sourceOptions: [string, string][] =
    preferences.mode === "online"
      ? [["online", "Online"]]
      : [
          ["all", "All"],
          ["device", "This device"],
          ["server", "Flux Server"],
          ...(preferences.mode === "local"
            ? []
            : [["online", "Online"] as [string, string]]),
        ];
  const {
    appInfo,
    availableUpdate,
    updateChecking,
    updateDownloading,
    updateProgress,
    updateStatusText,
    handleCheckUpdate,
    handleDownloadAndInstall,
    offerOta,
    otaPending,
    policy,
  } = useAppUpdates(online);
  const hasAppUpdate = offerOta || Boolean(availableUpdate);
  let appUpdateLabel = updateChecking ? "Checking…" : "Check";
  if (hasAppUpdate) appUpdateLabel = offerOta ? (otaPending ? "Restart" : "Download") : "Update now";
  if (updateDownloading) appUpdateLabel = updateProgress === 100 ? "Install…" : "Updating…";
  const downloadFromGitHub = () =>
    action(async () => {
      // The release manifest is a plain file download. GitHub's REST API
      // allows 60 anonymous requests an hour per IP, which phones behind a
      // shared carrier address exhaust and then get HTTP 403.
      const fresh = await fetchMobilePolicy().catch(() => null);
      await Linking.openURL(fresh?.apkUrl ?? policy?.apkUrl ?? LATEST_RELEASE_URL);
    });
  const { reviewCount: review } = api.libraryStatus();
  return (
    <>
      <SettingsSectionLabel>Mode</SettingsSectionLabel>
      <AppearanceModeSelector
        value={preferences.theme}
        onChange={(theme) => updatePreferences({ theme })}
      />
      <SettingsGroup>
        <SettingsRow navigation title="Watching mode" icon={Tv} value={modeLabels[preferences.mode]} onPress={() => push("/watching-mode")} />
      </SettingsGroup>
      <SettingsSectionLabel>Flux Server & sources</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          navigation
          title="Flux Server"
          icon={HardDrive}
          value={serverValue}
          onPress={() => push("/server-connect")}
        />
        <SettingsRow
          navigation
          title="Library source"
          icon={Library}
          value={
            preferences.source === "all"
              ? "All"
              : preferences.source === "server"
                ? "Flux Server"
                : preferences.source === "device"
                  ? "This device"
                  : "Online"
          }
          onPress={() =>
            setPicker({
              title: "Library source",
              description:
                preferences.mode === "online"
                  ? "Fully online mode always browses the online catalog."
                  : "Choose what Home, Library, and Search show. All adds online titles in Hybrid mode.",
              value: preferences.source,
              options: sourceOptions,
              onSelect: (source) =>
                updatePreferences({
                  source: source as "device" | "server" | "all" | "online",
                }),
            })
          }
        />
      </SettingsGroup>
      <SettingsSectionLabel>Kids & family</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          navigation
          title="Kids & family mode"
          value={familyLevelLabels[preferences.familyLevel]}
          icon={Lock}
          onPress={() => push("/settings/family")}
        />
        <SettingsRow
          navigation
          title="Sync"
          value={syncState.config ? "On" : "Off"}
          icon={RefreshCw}
          onPress={() => push("/settings/sync")}
        />
        <SettingsRow
          navigation
          title="Hidden titles"
          value={hidden.length ? String(hidden.length) : undefined}
          icon={EyeOff}
          onPress={() => push("/settings/hidden")}
        />
      </SettingsGroup>
      <SettingsSectionLabel>Library</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow navigation title="Storage"
          icon={HardDrive}
          onPress={() => push("/storage")}
        />
        <SettingsRow
          navigation
          title="Watchlist"
          icon={ListVideo}
          onPress={() => push("/watchlist")}
        />
        {hasLocal && <>
        <SettingsRow
          navigation
          title="Library report"
          value={review ? `${review} to review` : undefined}
          icon={Library}
          onPress={() => navigate("/settings/report")}
        />
        <SettingsRow
          navigation
          title="Metadata & markers"
          icon={Film}
          onPress={() => push("/settings/metadata")}
        />
        <SettingsRow
          navigation
          title="Media folders"
          icon={Folder}
          onPress={() => push("/settings/folders")}
        />
        <SettingsRow
          title={localLibrary.scanning ? "Scanning…" : "Scan library"}
          icon={RefreshCw}
          onPress={
            busy || localLibrary.scanning
              ? undefined
              : () => void action(() => localLibrary.scan())
          }
        />
        <SettingsRow navigation title="Reconnect media"
          icon={RefreshCw}
          onPress={() => push("/library-recovery")}
        />
        </>}
      </SettingsGroup>
      {hasLocal && localLibrary.issues.map((issue) => (
        <Notice key={issue} message={issue} />
      ))}
      <SettingsSectionLabel>Playback</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          navigation
          title="Playback settings"
          icon={Gauge}
          onPress={() => push("/settings/playback")}
        />
      </SettingsGroup>
      <SettingsSectionLabel>About</SettingsSectionLabel>
      <SettingsGroup>
        <View className="border-b-[0.33px] border-border px-4 py-3.5">
          <View className="flex-row items-start gap-3.5">
            <View className="h-5 w-6 items-center justify-center">
              <Download size={20} color={colors.muted} />
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-[15px] leading-5 font-archivo-medium text-foreground">
                App update
              </Text>
              <Text
                className={cn(
                  "text-[12px] leading-[18px] font-archivo-regular",
                  updateDownloading || updateProgress !== null
                    ? "text-foreground"
                    : "text-muted",
                )}
              >
                {updateProgress !== null
                  ? updateProgress === 100
                    ? updateStatusText
                    : `Downloading update… ${updateProgress}%`
                  : updateStatusText ||
                    (appInfo
                      ? `Version ${appInfo.versionName}`
                      : "Version checking…")}
              </Text>
            </View>
          </View>
          <View className="mt-3 flex-row gap-3">
            <View className="flex-1">
              <Button
                label={appUpdateLabel}
                primary={hasAppUpdate}
                disabled={(!online && !otaPending) || updateChecking || updateDownloading}
                onPress={() =>
                  void (hasAppUpdate
                    ? handleDownloadAndInstall()
                    : handleCheckUpdate())
                }
                className="min-h-11 w-full px-3 py-2.5"
              />
            </View>
            <View className="flex-1">
              <Button
                label="Get from GitHub"
                disabled={busy || !online}
                onPress={() => void downloadFromGitHub()}
                className="min-h-11 w-full px-3 py-2.5"
              />
            </View>
          </View>
        </View>
        <SettingsRow
          title="Open Source Licenses"
          navigation
          onPress={() => push("/settings/licenses")}
        />
      </SettingsGroup>
    </>
  );
}
