/// Personal settings panels: appearance, account security, paired devices, and
/// playback defaults. These follow the viewer across every screen and never
/// assume administrator access.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Laptop, LogOut, Monitor, Moon, Smartphone, Sun } from "lucide-react";
import { Button, ListBox, Select, buttonVariants } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import {
  accountRequest,
  createPairingCode,
  listDevices,
  logout,
  removeRevokedDevice,
  revokeDevice,
  type AccountUser,
  type AuthDevice,
  type PairingCode,
} from "@/auth";
import { api } from "@/client";
import { queries } from "@/queries";
import { useTheme } from "@/lib/use-theme";
import { isPlaybackDiagnosticsEnabled, setPlaybackDiagnosticsEnabled } from "@/lib/playback-diagnostics-consent";
import {
  getPlaybackPreferences,
  savePlaybackPreferences,
  type PlaybackPreferences,
} from "@/lib/playback-preferences";
import { cx } from "@/lib/cx";
import { ProfilePhotoEditor } from "@/components/profile-photo";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsGlyph,
  SettingsItem,
  SettingsNote,
  SettingsPage,
  SettingsPair,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  SettingsTag,
} from "./section";
import type { ThemePreference } from "@/theme";

interface MeResponse {
  user: AccountUser;
  device: AuthDevice;
}

const THEME_CHOICES: Array<{
  value: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match system", icon: Monitor },
];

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

export function AppearancePanel() {
  const { preference, setPreference } = useTheme();
  return (
    <SettingsPage>
      <SettingsSection title="Theme" description="Reduced motion follows your system setting.">
        <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Theme">
          {THEME_CHOICES.map((choice) => {
            const Icon = choice.icon;
            const selected = preference === choice.value;
            return (
              <button
                key={choice.value}
                type="button"
                aria-pressed={selected}
                onClick={() => setPreference(choice.value)}
                className={cx(
                  "group flex flex-col gap-3 rounded-2xl bg-surface p-3 text-left outline-offset-2 transition-[box-shadow,background-color] duration-150 focus-visible:outline-2 focus-visible:outline-focus",
                  selected ? "ring-2 ring-foreground" : "hover:bg-surface-secondary",
                )}
              >
                <ThemeSwatch mode={choice.value} />
                <span className="flex items-center justify-between gap-2 px-1 pb-0.5">
                  <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                    <Icon size={14} aria-hidden className="text-muted" />
                    {choice.label}
                  </span>
                  {selected && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background">
                      <Check size={11} strokeWidth={3} aria-hidden />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}

/** A miniature of the app shell in each theme: top bar, poster row, accent. */
function ThemeSwatch({ mode }: { mode: ThemePreference }) {
  const pane = (dark: boolean) => (
    <span className={cx("flex flex-1 flex-col gap-1.5 p-2.5", dark ? "bg-[#060607]" : "bg-[#f5f5f5]")}>
      <span className={cx("h-1.5 w-1/3 rounded-full", dark ? "bg-[#2a2a2d]" : "bg-[#dcdcde]")} />
      <span className="mt-auto flex gap-1.5">
        {[0, 1, 2, 3].map((index) => (
          <span
            key={index}
            className={cx("h-9 w-6 rounded-[3px]", index === 0 ? "bg-accent" : dark ? "bg-[#1c1c1f]" : "bg-[#e1e1e3]")}
          />
        ))}
      </span>
    </span>
  );
  return (
    <span aria-hidden className="flex h-24 w-full overflow-hidden rounded-xl border border-border/70">
      {mode === "system" ? (
        <>
          {pane(false)}
          {pane(true)}
        </>
      ) : (
        pane(mode === "dark")
      )}
    </span>
  );
}

export function AccountPanel({ admin }: { admin: boolean }) {
  const me = useQuery<MeResponse>({
    queryKey: ["account"],
    queryFn: () => accountRequest<MeResponse>("/me"),
  });
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const changePassword = async () => {
    setBusy(true);
    setError("");
    try {
      await accountRequest("/password", { password, newPassword });
      setPassword("");
      setNewPassword("");
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not change the password.");
    } finally {
      setBusy(false);
    }
  };

  const user = me.data?.user;
  return (
    <SettingsPage>
      <SettingsPair>
        <SettingsSection
          title="Profile"
          action={
            admin ? (
              <Link to="/settings" search={{ tab: "users" }} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                Manage users
              </Link>
            ) : undefined
          }
        >
          <SettingsCard>
            <ProfilePhotoEditor user={user} />
            <SettingsRow label="Role">
              <span className="text-[13px] text-foreground">{user?.role === "admin" ? "Administrator" : "User"}</span>
            </SettingsRow>
            <SettingsRow label="Maturity limit">
              <span className="text-[13px] text-foreground">
                {user?.maxAge == null
                  ? "No limit"
                  : `Up to ${user.maxAge}${user.blockUnrated ? ", unrated hidden" : ""}`}
              </span>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="Password" description="At least 12 characters.">
          <form
            className="flex flex-1 flex-col overflow-hidden rounded-[1.25rem] bg-surface"
            onSubmit={(event) => {
              event.preventDefault();
              void changePassword();
            }}
          >
            <div className="grid gap-4 p-5">
              <label className="block space-y-1.5">
                <span className="block text-[12px] font-medium text-muted">Current password</span>
                <PasswordInput
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  fullWidth
                />
              </label>
              <label className="block space-y-1.5">
                <span className="block text-[12px] font-medium text-muted">New password</span>
                <PasswordInput
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  fullWidth
                />
              </label>
            </div>
            <div className="mt-auto flex flex-wrap items-center justify-end gap-3 border-t border-border/50 px-5 py-3">
              {error && <SettingsNote tone="danger" className="mr-auto">{error}</SettingsNote>}
              <Button type="submit" size="sm" isDisabled={busy || !password || newPassword.length < 12}>
                {busy ? "Changing…" : "Change password"}
              </Button>
            </div>
          </form>
        </SettingsSection>
      </SettingsPair>

      <SettingsSection title="Session">
        <SettingsCard>
          <SettingsRow label="Sign out of this device" description={me.data?.device.name}>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                void logout().then(() => window.location.assign("/"));
              }}
            >
              <LogOut size={14} />
              Sign out
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}

export function DevicesPanel() {
  const queryClient = useQueryClient();
  const me = useQuery<MeResponse>({
    queryKey: ["account"],
    queryFn: () => accountRequest<MeResponse>("/me"),
  });
  const devices = useQuery({ queryKey: ["my-devices"], queryFn: listDevices });
  const certificate = useQuery({
    queryKey: ["server-certificate"],
    queryFn: () => accountRequest<{ fingerprint: string | null }>("/certificate"),
  });
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmSignOut, setConfirmSignOut] = useState<AuthDevice | null>(null);

  const mint = async () => {
    setBusy(true);
    setError("");
    try {
      setPairing(await createPairingCode());
      setCopied(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create a pairing code.");
    } finally {
      setBusy(false);
    }
  };

  const copy = () => {
    if (!pairing) return;
    void navigator.clipboard
      .writeText(pairing.code)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  const currentDeviceId = me.data?.device.id;
  const list = devices.data ?? [];

  return (
    <SettingsPage>
      <SettingsSection title="Pair a device" description="Enter the code on a phone or TV to sign it in as you.">
        <SettingsCard>
          {pairing ? (
            <div className="page-enter flex flex-wrap items-center justify-between gap-4 px-5 py-5">
              <div className="min-w-0">
                <p className="select-all font-mono text-[2rem] font-semibold leading-none tracking-[0.22em] tabular-nums text-foreground">
                  {pairing.code}
                </p>
                <p className="mt-2 text-[12px] text-muted">Expires {formatTimestamp(pairing.expiresAt)}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onPress={copy}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void mint()}>
                  New code
                </Button>
                <Button size="sm" variant="ghost" onPress={() => setPairing(null)}>
                  Hide
                </Button>
              </div>
            </div>
          ) : (
            <SettingsRow label="Pairing code">
              <Button size="sm" isDisabled={busy} onPress={() => void mint()}>
                {busy ? "Creating…" : "Create code"}
              </Button>
            </SettingsRow>
          )}
        </SettingsCard>
        {error && <SettingsNote tone="danger">{error}</SettingsNote>}
      </SettingsSection>

      {certificate.data?.fingerprint && (
        <SettingsSection title="Server certificate">
          <SettingsCard>
            <p className="select-all break-all px-5 py-4 font-mono text-[12px] leading-relaxed text-foreground">
              {certificate.data.fingerprint}
            </p>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection title="Signed-in devices">
        <SettingsCard>
          {list.map((device) => {
            const current = device.id === currentDeviceId;
            return (
              <SettingsItem
                key={device.id}
                leading={
                  <SettingsGlyph>
                    {/iphone|ipad|android|phone|mobile/i.test(device.name) ? <Smartphone /> : <Laptop />}
                  </SettingsGlyph>
                }
                title={device.name}
                tags={
                  <>
                    {current && <SettingsTag>This device</SettingsTag>}
                    {device.revoked && <SettingsTag tone="danger">Signed out</SettingsTag>}
                  </>
                }
                meta={
                  <>
                    {device.revoked
                      ? "No longer signed in"
                      : device.lastSeen
                        ? `Last seen ${formatTimestamp(device.lastSeen)}`
                        : "Not used yet"}
                    {device.lastIp ? ` from ${device.lastIp}` : ""}
                  </>
                }
                actions={
                  device.revoked ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        void removeRevokedDevice(device.id).then(() =>
                          queryClient.invalidateQueries({ queryKey: ["my-devices"] }),
                        )
                      }
                    >
                      Remove
                    </Button>
                  ) : (
                    <Button size="sm" variant="danger-soft" onPress={() => setConfirmSignOut(device)}>
                      Sign out
                    </Button>
                  )
                }
              />
            );
          })}
          {!devices.isLoading && list.length === 0 && <SettingsEmpty>No devices are signed in yet.</SettingsEmpty>}
        </SettingsCard>
      </SettingsSection>

      <ConfirmDialog
        isOpen={confirmSignOut !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmSignOut(null);
        }}
        title={`Sign out ${confirmSignOut?.name ?? ""}?`}
        confirmLabel="Sign out"
        onConfirm={() => {
          const device = confirmSignOut;
          setConfirmSignOut(null);
          if (!device) return;
          void revokeDevice(device.id)
            .then(async () => {
              await queryClient.invalidateQueries({ queryKey: ["my-devices"] });
              if (device.id === currentDeviceId) window.location.reload();
            })
            .catch((caught) => setError(caught instanceof Error ? caught.message : "Could not revoke the device."));
        }}
      />
    </SettingsPage>
  );
}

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
        setSaveError(caught instanceof Error ? caught.message : "Could not save that preference.");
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
            <SettingsRow label="Audio language" description="Applies to everyone on this server." wide>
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

/** SQLite timestamps are UTC without a timezone suffix. */
function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "Not yet";
  try {
    const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}
