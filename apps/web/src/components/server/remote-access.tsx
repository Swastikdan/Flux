import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input } from "@heroui/react";
import { RotateCw } from "@keyline-icons/react";
import { api, type ServerSettings } from "@/client";
import { queries } from "@/queries";
import {
  SettingsCard,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/components/settings/section";

const splitList = (value: string) => value.split(/[\s,]+/).filter(Boolean);

const fields = (settings: ServerSettings) => ({
  publicUrl: settings.publicUrl ?? "",
  proxies: (settings.trustedProxies ?? []).join(", "),
  httpsPort: settings.httpsPort ? String(settings.httpsPort) : "",
  cert: settings.tlsCertPath ?? "",
  key: settings.tlsKeyPath ?? "",
});

/** Public address, reverse-proxy trust and the HTTPS certificate. */
export function RemoteAccessSection({ settings }: { settings: ServerSettings }) {
  const queryClient = useQueryClient();
  const status = useQuery({
    ...queries.serverStatus(),
    select: (data) => ({
      port: data.port,
      tls: data.tls,
      tlsFromEnvironment: data.tlsFromEnvironment,
    }),
  });
  const saved = fields(settings);
  const [draft, setDraft] = useState(saved);
  const edit = (field: keyof typeof saved) => (event: { target: { value: string } }) =>
    setDraft((cur) => ({ ...cur, [field]: event.target.value }));

  const certChanged = draft.cert.trim() !== saved.cert || draft.key.trim() !== saved.key;
  const patch: Record<string, unknown> = {};
  if (draft.publicUrl.trim() !== saved.publicUrl) patch.publicUrl = draft.publicUrl.trim();
  if (splitList(draft.proxies).join(", ") !== saved.proxies)
    patch.trustedProxies = splitList(draft.proxies);
  if (draft.httpsPort.trim() !== saved.httpsPort)
    patch.httpsPort = draft.httpsPort.trim() ? Number(draft.httpsPort) : 0;
  if (certChanged) {
    patch.tlsCertPath = draft.cert.trim();
    patch.tlsKeyPath = draft.key.trim();
  }
  const dirty = Object.keys(patch).length > 0;

  const check = useMutation({ mutationFn: api.checkReachability });
  const save = useMutation({
    mutationFn: () => api.updateSettings(patch),
    onSuccess: async (res) => {
      // The server normalizes addresses and expands `~`; show what it stored.
      setDraft(fields(res.settings as ServerSettings));
      check.reset();
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["server-status"] });
    },
  });

  const tls = status.data?.tls;
  const fromEnv = status.data?.tlsFromEnvironment;
  const result = check.data;

  return (
    <SettingsSection title="Remote access">
      <SettingsCard>
        <SettingsRow label="Public address" wide>
          <Input
            aria-label="Public address"
            placeholder="https://flux.example.com"
            value={draft.publicUrl}
            onChange={edit("publicUrl")}
            fullWidth
          />
        </SettingsRow>
        <SettingsRow label="Trusted proxies" wide>
          <Input
            aria-label="Trusted proxies"
            placeholder="127.0.0.1, ::1"
            value={draft.proxies}
            onChange={edit("proxies")}
            fullWidth
          />
        </SettingsRow>
        <SettingsRow label="HTTPS port" description="Restart Flux after changing this.">
          <Input
            type="number"
            min={1}
            max={65535}
            aria-label="HTTPS port"
            placeholder={String((status.data?.port ?? settings.port) + 1)}
            value={draft.httpsPort}
            onChange={edit("httpsPort")}
            className="w-28"
          />
        </SettingsRow>
        <SettingsRow
          label="Certificate"
          description={fromEnv ? "Set by FLUX_TLS_CERT." : undefined}
          wide
        >
          <Input
            aria-label="Certificate path"
            placeholder="/etc/letsencrypt/live/…/fullchain.pem"
            value={draft.cert}
            onChange={edit("cert")}
            disabled={fromEnv}
            fullWidth
          />
        </SettingsRow>
        <SettingsRow label="Private key" wide>
          <Input
            aria-label="Private key path"
            placeholder="/etc/letsencrypt/live/…/privkey.pem"
            value={draft.key}
            onChange={edit("key")}
            disabled={fromEnv}
            fullWidth
          />
        </SettingsRow>
        {tls && (
          <SettingsRow
            label={
              tls.source === "self-signed"
                ? "Self-signed certificate"
                : (tls.names[0] ?? "Supplied certificate")
            }
            description={
              tls.notAfter ? `Expires ${new Date(tls.notAfter).toLocaleDateString()}` : undefined
            }
          />
        )}
        <div className="flex justify-end gap-2 px-5 py-4">
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!settings.publicUrl || dirty || check.isPending}
            onPress={() => check.mutate()}
          >
            {check.isPending && <RotateCw size={14} className="animate-spin" />}
            {check.isPending ? "Checking…" : "Check address"}
          </Button>
          <Button size="sm" isDisabled={!dirty || save.isPending} onPress={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save settings"}
          </Button>
        </div>
      </SettingsCard>
      {save.isError && <SettingsNote tone="danger">{save.error.message}</SettingsNote>}
      {check.isError && <SettingsNote tone="danger">{check.error.message}</SettingsNote>}
      {result &&
        (result.reachable && result.trusted ? (
          <SettingsNote tone="success">
            Reachable at {result.url} in {result.latencyMs} ms.
          </SettingsNote>
        ) : (
          <SettingsNote tone={result.reachable ? "warning" : "danger"}>
            {result.message}
          </SettingsNote>
        ))}
    </SettingsSection>
  );
}
