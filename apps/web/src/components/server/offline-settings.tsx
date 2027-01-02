/// Offline library settings: server-owned prefetch preferences plus this
/// browser's own artwork cache estimate and controls.
import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw } from "@keyline-icons/react";
import { api } from "@/client";
import { queries } from "@/queries";
import { formatBytes } from "@/lib/format";
import { Button, Input } from "@heroui/react";
import {
  SettingsCard,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/components/settings/section";
import { clearPrefetchCache, getPrefetchStats, type PrefetchStats } from "@/lib/asset-prefetch";
import { clearLibraryCache, getLastSyncedAt, syncLibrary } from "@/lib/library-cache";

/**
 * Bounded integer field that clamps on commit, mirroring the server schema, so
 * typing "500" into a 1–10 field can never send an invalid preferred value.
 */
function NumberSetting({
  label,
  hint,
  value,
  min,
  max,
  suffix,
  onCommit,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const numeric = Number(draft);
    if (!Number.isFinite(numeric)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, Math.round(numeric)));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <SettingsRow label={label} description={hint}>
      <Input
        type="number"
        min={min}
        max={max}
        step={1}
        inputMode="numeric"
        aria-label={label}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="w-24"
      />
      {suffix && <span className="text-[12px] text-muted">{suffix}</span>}
    </SettingsRow>
  );
}

/**
 * Server-owned prefetch preferences plus this viewer's own cache estimate.
 * The cache lives in this browser/app profile, so the numbers and the clear
 * action here never describe another device's storage.
 */
export function OfflineLibrarySettings() {
  const queryClient = useQueryClient();
  const { data } = useQuery(queries.settings());
  const stats = useQuery({
    queryKey: ["prefetch-stats"],
    queryFn: getPrefetchStats,
    refetchInterval: 15_000,
  });
  const [message, setMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(getLastSyncedAt);

  const save = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });

  const sync = useMutation({
    mutationFn: syncLibrary,
    onSuccess: (result) => {
      setLastSyncedAt(getLastSyncedAt());
      setMessage(
        result.ok
          ? `Cached ${(result.titles ?? 0).toLocaleString()} title${result.titles === 1 ? "" : "s"}, ${(result.people ?? 0).toLocaleString()} cast page${
              result.people === 1 ? "" : "s"
            }, and ${(result.assets ?? 0).toLocaleString()} image${result.assets === 1 ? "" : "s"}.`
          : result.reason === "offline"
            ? "Connect to the server to sync the offline cache."
            : result.reason === "playing"
              ? "Playback is running. Sync the offline cache once it ends."
              : `Could not sync the offline cache${result.message ? `: ${result.message}` : "."}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["prefetch-stats"] });
    },
  });

  const clear = useMutation({
    mutationFn: async () => {
      const removed = await clearPrefetchCache();
      await clearLibraryCache();
      setLastSyncedAt(null);
      return removed;
    },
    onSuccess: ({ removed, bytes }) => {
      setMessage(
        removed
          ? `Cleared ${removed.toLocaleString()} cached image${removed === 1 ? "" : "s"} (~${formatBytes(bytes)}) and the saved catalog.`
          : "The offline cache is already empty.",
      );
      void queryClient.invalidateQueries({ queryKey: ["prefetch-stats"] });
    },
  });

  if (!data) return null;
  const s = data.settings;
  const measured: PrefetchStats | undefined = stats.data;

  return (
    <>
      <SettingsSection
        title="This device"
        description="Keeps the catalog and its images on this device, so Flux still works when the internet is down but your server is reachable."
      >
        <SettingsCard>
          <SettingsRow
            label="Offline copy"
            description={
              <>
                {measured && !measured.supported
                  ? "This browser cannot store an offline copy."
                  : measured
                    ? `${measured.count.toLocaleString()} image${measured.count === 1 ? "" : "s"}, about ${formatBytes(measured.bytes)} of ${formatBytes(measured.budgetBytes)}`
                    : "Reading cache usage…"}
                <br />
                {lastSyncedAt
                  ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}`
                  : "Not synced yet. It syncs on first load and after each scan."}
              </>
            }
          >
            <Button
              size="sm"
              variant="primary"
              onPress={() => {
                setMessage(null);
                sync.mutate();
              }}
              isDisabled={sync.isPending}
            >
              {sync.isPending && <RotateCw size={14} className="animate-spin" />}
              {sync.isPending ? "Syncing…" : "Sync now"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setMessage(null);
                clear.mutate();
              }}
              isDisabled={clear.isPending}
            >
              {clear.isPending && <RotateCw size={14} className="animate-spin" />}
              {clear.isPending ? "Clearing…" : "Clear cache"}
            </Button>
          </SettingsRow>
        </SettingsCard>
        {message && <SettingsNote>{message}</SettingsNote>}
        {sync.isError && <SettingsNote tone="danger">{sync.error.message}</SettingsNote>}
        {clear.isError && <SettingsNote tone="danger">{clear.error.message}</SettingsNote>}
      </SettingsSection>

      <SettingsSection
        title="Limits"
        description="Browser storage is an estimate; the browser may remove cached images when storage runs low."
      >
        <SettingsCard>
          <NumberSetting
            label="Image cache budget"
            hint="10 to 500 MB per device"
            value={s.prefetchMaxCacheMb}
            min={10}
            max={500}
            suffix="MB"
            onCommit={(value) => save.mutate({ prefetchMaxCacheMb: value })}
          />
          <NumberSetting
            label="Parallel image downloads"
            hint="1 to 10"
            value={s.prefetchMaxConcurrent}
            min={1}
            max={10}
            onCommit={(value) => save.mutate({ prefetchMaxConcurrent: value })}
          />
        </SettingsCard>
        {save.isError && <SettingsNote tone="danger">{save.error.message}</SettingsNote>}
      </SettingsSection>
    </>
  );
}
