/// Paired devices for the signed-in viewer: pairing codes, sessions, and
/// revoking access.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Laptop, Smartphone } from "@keyline-icons/react";
import { Button } from "@heroui/react";
import {
  accountRequest,
  createPairingCode,
  listDevices,
  removeRevokedDevice,
  revokeDevice,
  type AuthDevice,
  type PairingCode,
} from "@/auth";
import { formatTimestamp } from "@/lib/format";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsGlyph,
  SettingsItem,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsTag,
} from "@/components/settings/section";
import type { MeResponse } from "@/components/settings/account-panel";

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
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not create a pairing code. Try again.",
      );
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
      <SettingsSection
        title="Pair a device"
        description="Enter the code on a phone or TV to sign it in as you."
      >
        <SettingsCard>
          {pairing ? (
            <div className="page-enter flex flex-wrap items-center justify-between gap-4 px-5 py-5">
              <div className="min-w-0">
                <p className="select-all font-mono text-[2rem] font-semibold leading-none tracking-[0.22em] tabular-nums text-foreground">
                  {pairing.code}
                </p>
                <p className="mt-2 text-[12px] text-muted">
                  Expires {formatTimestamp(pairing.expiresAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onPress={copy}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy code"}
                </Button>
                <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void mint()}>
                  New code
                </Button>
                <Button size="sm" variant="ghost" onPress={() => setPairing(null)}>
                  Hide code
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
            const lastSeen = formatTimestamp(device.lastSeen);
            const activity = device.revoked
              ? "No longer signed in"
              : lastSeen
                ? `Last seen ${lastSeen}`
                : device.lastSeen
                  ? "Signed in"
                  : "Not used yet";
            return (
              <SettingsItem
                key={device.id}
                leading={
                  <SettingsGlyph>
                    {/iphone|ipad|android|phone|mobile/i.test(device.name) ? (
                      <Smartphone />
                    ) : (
                      <Laptop />
                    )}
                  </SettingsGlyph>
                }
                title={device.name}
                tags={
                  <>
                    {current && <SettingsTag>This device</SettingsTag>}
                    {device.revoked && <SettingsTag tone="danger">Signed out</SettingsTag>}
                  </>
                }
                meta={device.lastIp ? `${activity} from ${device.lastIp}` : activity}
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
                      Remove device
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => setConfirmSignOut(device)}
                    >
                      Sign out device
                    </Button>
                  )
                }
              />
            );
          })}
          {!devices.isLoading && list.length === 0 && (
            <SettingsEmpty>No devices are signed in yet.</SettingsEmpty>
          )}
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
            .catch((caught) =>
              setError(
                caught instanceof Error
                  ? caught.message
                  : `Could not sign out ${device.name}. Try again.`,
              ),
            );
        }}
      />
    </SettingsPage>
  );
}
