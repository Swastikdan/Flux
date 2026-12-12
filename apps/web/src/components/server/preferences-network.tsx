/// Network section of the server preferences: who can connect, LAN
/// addresses, log level, this client's server, and reported playback issues.
import { Link } from "@tanstack/react-router";
import { Copy, Check } from "@keyline-icons/react";
import { Button, ListBox, Select, buttonVariants } from "@heroui/react";
import type { SettingsResponse } from "@/client";
import {
  getApiBase,
  getConfiguredServerBase,
  hasServerOverride,
  serverCandidateKind,
} from "@/server-config";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsItem,
  SettingsRow,
  SettingsSection,
} from "@/components/settings/section";
import { RemoteAccessSection } from "@/components/server/remote-access";
import type { ServerPreferences } from "@/components/server/use-server-preferences";

/** Network sharing, logging, connected-server, and playback-issue settings. */
export function NetworkPreferences({
  prefs,
  data,
}: {
  prefs: ServerPreferences;
  data: SettingsResponse;
}) {
  const { status, playbackDiagnostics, copiedUrl, copyLanUrl, save } = prefs;
  const s = data.settings;
  const connectedServer = getConfiguredServerBase();
  const connectedKind = serverCandidateKind(connectedServer);
  const connectionLabel =
    connectedKind === "lan" ? "local network" : connectedKind === "remote" ? "remote" : "saved";
  const playbackIssues =
    playbackDiagnostics.data?.events.filter((event) => event.kind !== "startup") ?? [];

  return (
    <>
      <SettingsSection
        title="Local network"
        description={`Flux serves on port ${status.data?.port ?? s.port}.`}
      >
        <SettingsCard>
          <SettingsRow label="Who can connect" description="Restart Flux after changing this." wide>
            <Select
              aria-label="Who can connect"
              selectedKey={s.bindAddress}
              onSelectionChange={(key) => save.mutate({ bindAddress: String(key) })}
              className="w-full"
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {[
                    { value: "127.0.0.1", label: "This computer only" },
                    { value: "0.0.0.0", label: "Devices on my network" },
                  ].map((opt) => (
                    <ListBox.Item key={opt.value} id={opt.value} textValue={opt.label}>
                      {opt.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </SettingsRow>
          {status.data?.restartRequired ? (
            <SettingsRow
              label={<span className="text-warning-soft-foreground">Restart required</span>}
              description={
                <>
                  Still listening on{" "}
                  <span className="font-mono">
                    {status.data.bind}:{status.data.port}
                  </span>
                  .
                </>
              }
            />
          ) : status.data?.bind === "0.0.0.0" ? (
            status.data.lanUrls?.length ? (
              status.data.lanUrls.map((url) => (
                <SettingsRow
                  key={url}
                  label={<span className="font-mono">{url}</span>}
                  description="Enter this address on another device."
                >
                  <Button size="sm" variant="secondary" onPress={() => copyLanUrl(url)}>
                    {copiedUrl === url ? <Check size={14} /> : <Copy size={14} />}
                    {copiedUrl === url ? "Copied" : "Copy"}
                  </Button>
                </SettingsRow>
              ))
            ) : (
              <SettingsRow
                label="No network address found"
                description="Connect this computer to Wi-Fi or Ethernet, then refresh."
              />
            )
          ) : null}
          <SettingsRow label="Log level" wide>
            <Select
              aria-label="Log level"
              selectedKey={data.logLevel}
              onSelectionChange={(key) => save.mutate({ logLevel: String(key) })}
              className="w-full"
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {[
                    { value: "debug", label: "Debug" },
                    { value: "info", label: "Info" },
                    { value: "warn", label: "Warnings" },
                    { value: "error", label: "Errors only" },
                  ].map((opt) => (
                    <ListBox.Item key={opt.value} id={opt.value} textValue={opt.label}>
                      {opt.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <RemoteAccessSection settings={s} />

      <SettingsSection title="This client">
        <SettingsCard>
          <SettingsRow
            label={connectedServer}
            description={`Connected via ${connectionLabel}. ${hasServerOverride() ? "Saved on this device." : "Follows the address this page was opened from."}`}
          >
            <Link to="/connect" className={buttonVariants({ size: "sm", variant: "secondary" })}>
              Change server
            </Link>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Playback issues"
        description="Devices that share diagnostics report here. The latest 100 stay in memory."
      >
        <SettingsCard>
          {playbackIssues.slice(0, 5).map((event, index) => (
            <SettingsItem
              key={`${event.at}-${index}`}
              title={
                <span
                  className={
                    event.kind === "error"
                      ? "text-danger-soft-foreground"
                      : "text-warning-soft-foreground"
                  }
                >
                  {event.kind === "error"
                    ? `Playback error ${event.mediaErrorCode ?? ""}`
                    : `Rebuffer ${event.durationMs ?? 0} ms`}
                </span>
              }
              meta={event.path ?? "Unknown path"}
              actions={
                <time dateTime={event.at} className="text-[12px] text-muted">
                  {new Date(event.at).toLocaleString()}
                </time>
              }
            />
          ))}
          {playbackIssues.length === 0 && (
            <SettingsEmpty>No playback errors or stalls recorded.</SettingsEmpty>
          )}
          <p className="px-5 py-3 text-[12px] text-muted">
            Server v{status.data?.version ?? "—"}, client {window.location.origin}, API{" "}
            {getApiBase()}
          </p>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
