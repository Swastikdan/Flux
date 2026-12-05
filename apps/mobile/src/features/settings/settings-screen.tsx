/**
 * Settings and its sub-pages. One screen hosts every page so they share the
 * header, the single-action busy state, the message notice and the option
 * picker; each page's content lives in `components/`.
 */

import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import { localLibrary } from "@/core/library/local-runtime";
import { Notice } from "@/shared/ui/notice";
import { PageHeader } from "@/shared/ui/page-header";
import { ScreenContent } from "@/shared/ui/screen";
import { Updates } from "@/features/settings/components/app-updates";
import { FamilySettings } from "@/features/settings/components/family-settings";
import { FolderSettings } from "@/features/settings/components/folder-settings";
import { HiddenTitlesSettings } from "@/features/settings/components/hidden-titles-settings";
import { MetadataSettings } from "@/features/settings/components/metadata-settings";
import { OptionPicker, type OptionPickerState } from "@/features/settings/components/option-picker";
import { PlaybackSettings } from "@/features/settings/components/playback-settings";
import { SettingsOverview } from "@/features/settings/components/settings-overview";
import { useFolderBrowser } from "@/features/settings/hooks/use-folder-browser";
import type { SettingsActions } from "@/features/settings/lib/settings-actions";

const PAGE_TITLES = {
  settings: "Settings",
  folders: "Media folders",
  updates: "App updates",
  metadata: "Metadata & markers",
  playback: "Playback",
  family: "Kids & family",
  hidden: "Hidden titles",
} as const;

export function SettingsScreen({
  page = "settings",
}: {
  page?:
    | "settings"
    | "folders"
    | "updates"
    | "metadata"
    | "playback"
    | "family"
    | "hidden";
}) {
  const [, update] = useState(0);
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState("");
  const folderScroll = useRef<ScrollView>(null);
  const browser = useFolderBrowser(folderScroll);
  const { expandedFolder, folderFiles, folderRecords, folderTitles } = browser;
  const [message, setMessage] = useState("");
  const { runtime, preferences } = useClient();
  const hasLocal = preferences.mode !== "online";
  useEffect(() => runtime.subscribe(() => update((n) => n + 1)), [runtime]);
  const action = async (fn: () => Promise<void>, key = "") => {
    if (busy) return;
    setBusy(true);
    setActiveAction(key);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      if (!/cancel/i.test(String(e)))
        setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setActiveAction("");
    }
  };
  const [picker, setPicker] = useState<OptionPickerState | null>(null);
  const actions: SettingsActions = { busy, action, activeAction, setMessage, setPicker };
  return (
    <View className="flex-1 bg-background">
      <PageHeader
        onBack={expandedFolder ? browser.back : undefined}
        subtitle={
          expandedFolder
            ? `${folderTitles.length} ${folderTitles.length === 1 ? "title" : "titles"} · ${folderRecords.length} files`
            : page === "family"
              ? "Titles above the limit are hidden and blocked. Changes are PIN-protected."
              : page === "folders"
                ? "Videos stay in their original folders."
                : undefined
        }
        title={
          expandedFolder
            ? folderFiles
              ? "Files"
              : localLibrary.state.roots.find((r) => r.uri === expandedFolder)
                  ?.name || "Media folder"
            : PAGE_TITLES[page]
        }
      />
      <ScreenContent>
      <ScrollView
        ref={folderScroll}
        className="flex-1 bg-background"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 4,
          paddingBottom: 36,
          flexGrow: page === "hidden" ? 1 : undefined,
          gap: 14,
        }}
       showsVerticalScrollIndicator={false}>
        <OptionPicker picker={picker} onClose={() => setPicker(null)} />
        {!!message && <Notice message={message} />}
        {page === "settings" && <SettingsOverview {...actions} />}
        {page === "playback" && <PlaybackSettings setPicker={setPicker} />}
        {page === "folders" && (
          <FolderSettings busy={busy} action={action} browser={browser} />
        )}
        {page === "metadata" && hasLocal && <MetadataSettings {...actions} />}
        {page === "family" && <FamilySettings />}
        {page === "hidden" && <HiddenTitlesSettings />}
        {page === "updates" && <Updates />}
      </ScrollView>
      </ScreenContent>
    </View>
  );
}
