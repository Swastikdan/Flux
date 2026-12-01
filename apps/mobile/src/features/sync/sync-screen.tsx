import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { defaultSyncUrl, isDefaultServer, syncRuntime } from "@/core/sync/sync-runtime";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import { Check, Cloud, Copy, LinkIcon, ServerStack } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/notice";
import { PageHeader } from "@/shared/ui/page-header";
import { SecretInput } from "@/shared/ui/secret-input";
import { Spinner } from "@/shared/ui/spinner";
import { Tappable } from "@/shared/ui/tappable";
import { ToggleSwitch } from "@/shared/ui/toggle-switch";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { SettingsRow } from "@/features/settings/components/settings-row";

function since(time: number | null) {
  if (!time) return "Never";
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(time).toLocaleDateString();
}

function host(url: string) {
  return url.replace(/^https?:\/\//, "");
}

const phaseLabel = {
  idle: "Up to date",
  syncing: "Syncing…",
  offline: "Waiting for a connection",
  error: "Will retry shortly",
  unauthorized: "Signed out",
  stopped: "Off",
} as const;

export function useSyncSnapshot() {
  return useSyncExternalStore(syncRuntime.subscribe, syncRuntime.get, syncRuntime.get);
}

function SectionLabel({ children }: { children: string }) {
  return <Text className="px-1 font-archivo-medium text-[13px] uppercase tracking-[0.6px] text-muted">{children}</Text>;
}

/** A value with a copy button; shows "Copied" for a moment after a tap. */
function CopyField({ value, label, large }: { value: string; label: string; large?: boolean }) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Tappable
      feedback="highlight"
      accessibilityRole="button"
      accessibilityLabel={`Copy ${label}`}
      onPress={() => {
        void Clipboard.setStringAsync(value).then(() => {
          triggerHaptic("light");
          setCopied(true);
        });
      }}
      className="flex-row items-center gap-3 rounded-[14px] border border-foreground/[0.08] bg-background px-4 py-3"
    >
      <Text selectable numberOfLines={large ? 1 : 2}
        className={large
          ? "flex-1 text-center font-archivo-black text-[30px] tracking-[5px] text-foreground"
          : "flex-1 font-archivo-medium text-[14px] text-foreground"}>
        {value}
      </Text>
      <View className="flex-row items-center gap-1.5 rounded-full bg-foreground/[0.08] px-3 py-1.5">
        {copied ? <Check size={15} color={colors.ink} /> : <Copy size={15} color={colors.ink} />}
        <Text className="font-archivo-medium text-[12px] text-foreground">{copied ? "Copied" : "Copy"}</Text>
      </View>
    </Tappable>
  );
}

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.round((until - now) / 1000));
  return <>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</>;
}

export function SyncScreen() {
  const colors = useColors();
  const dialog = useAppDialog();
  const { config, status, link } = useSyncSnapshot();
  const [custom, setCustom] = useState(!defaultSyncUrl || Boolean(config && !isDefaultServer(config.url)));
  const [url, setUrl] = useState(config && !isDefaultServer(config.url) ? config.url : "");
  const [token, setToken] = useState("");
  const [useToken, setUseToken] = useState(config?.method === "token");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const server = custom ? url.trim() : defaultSyncUrl ?? "";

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

  function changeServer() {
    dialog("Change sync server?",
      "This device signs out of its current sync server. Your progress and lists on this device stay, and upload to the new server once you sign in.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Change server",
          onPress: () => void run(async () => {
            await syncRuntime.disconnect();
            setCustom(true);
            setUrl("");
          }),
        },
      ]);
  }

  const inputClass = "rounded-[14px] bg-surface px-4 py-3.5 font-archivo-regular text-[16px] text-foreground";
  const card = "overflow-hidden rounded-[20px] bg-surface";

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 48 }}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <PageHeader title="Sync" className="px-0" />

      {/* Hero */}
      <View className="flex-row items-center gap-4 rounded-[20px] bg-surface p-5">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-foreground/[0.08]">
          <Cloud size={24} color={colors.ink} />
        </View>
        <View className="flex-1 gap-1">
          <Text className="font-archivo-bold text-[16px] text-foreground">
            {config ? phaseLabel[status.phase] : "Pick up where you left off"}
          </Text>
          <Text className="font-archivo-regular text-[13px] leading-[19px] text-muted">
            {config
              ? `Last synced ${since(status.lastSyncAt).toLowerCase()}${status.pending ? ` · ${status.pending} waiting` : ""}`
              : "Watch progress and your watchlist follow you across phones, TVs and computers. Your videos never leave this device."}
          </Text>
        </View>
        {config && status.phase === "syncing" && <Spinner size="sm" />}
      </View>

      {config ? (
        <>
          {status.error && status.phase !== "idle" && <Notice kind={status.phase === "unauthorized" ? "error" : "info"} message={status.error} />}
          <View className="gap-2.5">
            <SectionLabel>Account</SectionLabel>
            <View className={card}>
              <SettingsRow icon={isDefaultServer(config.url) ? Cloud : ServerStack}
                title={isDefaultServer(config.url) ? "Flux Sync" : "Custom server"}
                subtitle={host(config.url)} value="Change" onPress={changeServer} />
              <SettingsRow title="Signed in with" value={config.method === "device" ? "Account" : "Access token"} />
              <SettingsRow title="Linked" value={new Date(config.linkedAt).toLocaleDateString()} />
            </View>
          </View>
          <View className="gap-2.5">
            {status.phase === "unauthorized" ? (
              <Button primary label="Sign in again" disabled={busy}
                onPress={() => void run(() => config.method === "device" ? syncRuntime.link(config.url) : Promise.reject(new Error("Change server and enter the access token again.")))} />
            ) : (
              <Button primary label="Sync now" disabled={busy || status.phase === "syncing"} onPress={() => void run(() => syncRuntime.syncNow())} />
            )}
            <Button label="Download everything again" disabled={busy} onPress={() => void run(() => syncRuntime.resync())} />
          </View>
          <View className={card}>
            <SettingsRow title="Turn off sync on this device" subtitle="Signs this device out. Everything on it stays."
              onPress={busy ? undefined : () => void run(() => syncRuntime.disconnect())} />
            <SettingsRow danger title="Delete my synced data"
              subtitle="Removes your progress and lists from the server and signs out every device."
              onPress={busy ? undefined : () => dialog("Delete synced data?",
                "This removes your synced progress and lists from the sync server and signs out every device. Data on this phone stays.",
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Delete", style: "destructive", onPress: () => void run(() => syncRuntime.disconnect({ deleteCloudData: true })) },
                ])} />
          </View>
        </>
      ) : null}

      {link ? (
        <View className="gap-4 rounded-[20px] bg-surface p-5">
          <View className="flex-row items-center gap-3">
            <Spinner size="sm" />
            <Text className="flex-1 font-archivo-bold text-[16px] text-foreground">Waiting for approval</Text>
            <Text className="font-archivo-medium text-[12px] text-muted">Expires in <Countdown until={link.expiresAt} /></Text>
          </View>
          <View className="gap-2">
            <Text className="font-archivo-medium text-[13px] text-muted">1 · On any phone or computer, open</Text>
            <CopyField value={link.verificationUri} label="sign-in link" />
          </View>
          <View className="gap-2">
            <Text className="font-archivo-medium text-[13px] text-muted">2 · Sign in or create an account, then enter</Text>
            <CopyField value={link.userCode} label="code" large />
          </View>
          <Button primary label="Open on this phone" onPress={() => void Linking.openURL(link.verificationUriComplete)} />
          <Button label="Cancel" onPress={() => syncRuntime.cancelLink()} />
        </View>
      ) : !config ? (
        <>
          <View className="gap-2.5">
            <SectionLabel>Sync server</SectionLabel>
            <View className={card}>
              {defaultSyncUrl && (
                <SettingsRow icon={Cloud} title="Flux Sync" subtitle={`Recommended · ${host(defaultSyncUrl)}`}
                  selected={!custom} onPress={() => { setCustom(false); setUseToken(false); }} />
              )}
              <SettingsRow icon={ServerStack} title="Custom server" subtitle="Your own self-hosted Flux Sync or Flux Server"
                selected={custom} onPress={() => setCustom(true)} />
            </View>
          </View>

          {custom && (
            <View className="gap-3">
              <TextInput value={url} onChangeText={setUrl} placeholder="https://sync.example.com" placeholderTextColor={colors.quiet}
                keyboardType="url" autoCapitalize="none" autoCorrect={false} className={inputClass} accessibilityLabel="Sync server address" />
              <View className="flex-row items-center gap-3 rounded-[14px] bg-surface px-4 py-3">
                <View className="flex-1 gap-0.5">
                  <Text className="font-archivo-medium text-[15px] text-foreground">Use an access token</Text>
                  <Text className="font-archivo-regular text-[12px] text-muted">For servers set up without accounts</Text>
                </View>
                <ToggleSwitch value={useToken} onValueChange={setUseToken} accessibilityLabel="Use an access token" />
              </View>
              {useToken && (
                <SecretInput value={token} onChangeText={setToken} placeholder="Access token" placeholderTextColor={colors.quiet}
                  className={inputClass} accessibilityLabel="Access token" />
              )}
            </View>
          )}

          <Button primary label={busy ? "Connecting…" : useToken && custom ? "Connect" : "Sign in"}
            disabled={busy || !server || (custom && useToken && !token.trim())}
            onPress={() => void run(() => custom && useToken ? syncRuntime.connectWithToken(server, token) : syncRuntime.link(server))} />
          <View className="flex-row items-start gap-2 px-1">
            <LinkIcon size={14} color={colors.muted} />
            <Text className="flex-1 font-archivo-regular text-[12px] leading-[18px] text-muted">
              You will get a short code and a link to approve it from any browser. You can change the server at any time
              in Settings → Sync. To run your own, see the Flux Sync self-hosting guide (Docker or Cloudflare).
            </Text>
          </View>
        </>
      ) : null}
      {!!error && <Notice kind="error" message={error} />}
    </ScrollView>
  );
}
