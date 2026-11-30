import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useState, useSyncExternalStore } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { syncRuntime } from "@/core/sync/sync-runtime";
import { useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";
import { PageHeader } from "@/shared/ui/page-header";
import { SecretInput } from "@/shared/ui/secret-input";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { SettingsRow } from "@/features/settings/components/settings-row";

const defaultUrl: string = typeof Constants.expoConfig?.extra?.syncUrl === "string" ? Constants.expoConfig.extra.syncUrl : "";

function since(time: number | null) {
  if (!time) return "Never";
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(time).toLocaleDateString();
}

const phaseLabel = {
  idle: "Up to date",
  syncing: "Syncing…",
  offline: "Waiting for a connection",
  error: "Will retry",
  unauthorized: "Signed out",
  stopped: "Off",
} as const;

export function useSyncSnapshot() {
  return useSyncExternalStore(syncRuntime.subscribe, syncRuntime.get, syncRuntime.get);
}

export function SyncScreen() {
  const colors = useColors();
  const dialog = useAppDialog();
  const { config, status, link } = useSyncSnapshot();
  const [url, setUrl] = useState(config?.url ?? defaultUrl);
  const [token, setToken] = useState("");
  const [useToken, setUseToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const inputClass = "rounded-[14px] bg-surface px-4 py-3.5 font-archivo-regular text-[16px] text-foreground";

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <PageHeader title="Sync" className="px-0" />
      <Text className="font-archivo-regular text-[14px] leading-5 text-muted">
        Optional. Keeps watch progress and your watchlist in step across your devices. Your videos never leave
        this phone. Use the Flux Sync service or run your own.
      </Text>

      {config ? (
        <>
          <View className="overflow-hidden rounded-[18px] bg-surface">
            <SettingsRow title="Status" value={phaseLabel[status.phase]} subtitle={status.error ?? undefined} />
            <SettingsRow title="Last synced" value={since(status.lastSyncAt)} />
            <SettingsRow title="Waiting to upload" value={String(status.pending)} />
            <SettingsRow title="Server" subtitle={config.url} />
          </View>
          {status.phase === "unauthorized" ? (
            <Button primary label="Sign in again" disabled={busy}
              onPress={() => void run(() => config.method === "device" ? syncRuntime.link(config.url) : Promise.reject(new Error("Disconnect and enter the access token again.")))} />
          ) : (
            <Button primary label="Sync now" disabled={busy || status.phase === "syncing"} onPress={() => void run(() => syncRuntime.syncNow())} />
          )}
          <Button label="Download everything again" disabled={busy} onPress={() => void run(() => syncRuntime.resync())} />
          <Button label="Turn off sync on this device" disabled={busy}
            onPress={() => void run(() => syncRuntime.disconnect())} />
          <Button label="Delete my synced data" disabled={busy}
            onPress={() => dialog("Delete synced data?",
              "This removes your synced progress and lists from the sync server and signs out every device. Data on this phone stays.",
              [
                { text: "Cancel", style: "cancel" },
                { text: "Delete", style: "destructive", onPress: () => void run(() => syncRuntime.disconnect({ deleteCloudData: true })) },
              ])} />
        </>
      ) : link ? (
        <View className="gap-3 rounded-[18px] bg-surface p-5">
          <Text className="font-archivo-medium text-[15px] text-foreground">Finish signing in in your browser</Text>
          <Text className="font-archivo-regular text-[14px] text-muted">Approve this code on the page that opened:</Text>
          <Text selectable accessibilityLabel={`Code ${link.userCode.split("").join(" ")}`}
            className="py-2 text-center font-archivo-black text-[32px] tracking-[6px] text-foreground">{link.userCode}</Text>
          <Text selectable className="text-center font-archivo-regular text-[13px] text-muted">{link.verificationUri}</Text>
          <Button primary label="Open sign-in page" onPress={() => void Linking.openURL(link.verificationUriComplete)} />
          <Button label="Cancel" onPress={() => syncRuntime.cancelLink()} />
        </View>
      ) : (
        <View className="gap-3">
          <Text className="font-archivo-medium text-[13px] text-muted">Sync server</Text>
          <TextInput value={url} onChangeText={setUrl} placeholder="sync.example.com" placeholderTextColor={colors.quiet}
            keyboardType="url" autoCapitalize="none" autoCorrect={false} className={inputClass} accessibilityLabel="Sync server" />
          {useToken && (
            <SecretInput value={token} onChangeText={setToken} placeholder="Access token" placeholderTextColor={colors.quiet}
              className={inputClass} accessibilityLabel="Access token" />
          )}
          <Button primary label={useToken ? "Connect" : "Sign in with browser"} disabled={busy || !url.trim() || (useToken && !token.trim())}
            onPress={() => void run(() => useToken ? syncRuntime.connectWithToken(url, token) : syncRuntime.link(url))} />
          <Button label={useToken ? "Sign in with an account instead" : "Use an access token (self-hosted)"}
            onPress={() => setUseToken(!useToken)} />
        </View>
      )}
      {!!error && <Notice kind="error" message={error} />}
    </ScrollView>
  );
}
