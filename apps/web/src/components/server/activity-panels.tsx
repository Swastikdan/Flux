/// Live server activity for the general settings page: system usage,
/// active playback sessions and signed-in devices, and trickplay generation.
import { useState, useEffect, useRef, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RotateCw,
  ChevronDown,
  Monitor,
  Smartphone,
  Square,
  ShieldOff,
} from "@keyline-icons/react";
import { api } from "@/client";
import { queries } from "@/queries";
import { Button, ProgressBar } from "@heroui/react";
import { cx } from "@/lib/cx";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsGlyph,
  SettingsItem,
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsTag,
} from "@/components/settings/section";

export function TrickplayPanel() {
  const queryClient = useQueryClient();
  const status = useQuery(queries.trickplay());
  const run = useMutation({
    mutationFn: api.runTrickplay,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["trickplay-status"] });
    },
  });
  const data = status.data;
  const percent = data && data.total > 0 ? Math.round((data.ready / data.total) * 100) : 0;
  return (
    <SettingsSection
      title="Scrub thumbnails"
      description="Previews while scrubbing. They build on first play; generate them ahead of time here."
    >
      <SettingsCard>
        <SettingsRow
          label={
            data
              ? `${data.ready.toLocaleString()} of ${data.total.toLocaleString()} files ready`
              : "…"
          }
          description={
            !data
              ? undefined
              : !data.ffmpegAvailable
                ? "FFmpeg was not found on this machine."
                : data.running || data.queued > 0
                  ? `${data.queued} queued${data.activeFileId ? `, working on file ${data.activeFileId}` : ""}`
                  : data.failed > 0
                    ? `${data.failed} failed`
                    : "Up to date"
          }
        >
          <Button
            size="sm"
            variant="secondary"
            onPress={() => run.mutate()}
            isDisabled={run.isPending || !data?.ffmpegAvailable}
          >
            <RotateCw size={14} className={run.isPending || data?.running ? "animate-spin" : ""} />
            {run.isPending ? "Queuing…" : "Generate missing"}
          </Button>
        </SettingsRow>
        {data && (
          <div className="px-5 py-4">
            <ProgressBar aria-label="Scrub thumbnail coverage" value={percent} className="w-full">
              <ProgressBar.Track className="h-1.5 overflow-hidden rounded-full bg-border">
                <ProgressBar.Fill className="rounded-full bg-foreground/70 transition-[width] duration-300" />
              </ProgressBar.Track>
            </ProgressBar>
          </div>
        )}
      </SettingsCard>
      {run.data?.requested != null && (
        <SettingsNote tone="success">
          Queued {run.data.requested} file{run.data.requested === 1 ? "" : "s"}.
        </SettingsNote>
      )}
    </SettingsSection>
  );
}

export function ActiveSessionsPanel() {
  const queryClient = useQueryClient();
  const sessions = useQuery(queries.sessions());
  const devices = useQuery(queries.devices());
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["sessions"] });
    await queryClient.invalidateQueries({ queryKey: ["devices"] });
  };
  const stop = useMutation({
    mutationFn: api.stopSession,
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: api.revokeDevice,
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: api.removeDevice,
    onSuccess: refresh,
  });

  const active = sessions.data?.sessions.filter((session) => session.active) ?? [];
  const recent = sessions.data?.sessions.filter((session) => !session.active) ?? [];
  const paired = devices.data?.devices ?? [];
  const [confirmRevoke, setConfirmRevoke] = useState<{ id: number; name: string } | null>(null);

  return (
    <>
      <SettingsSection
        title="Now playing"
        description="Stop ends a stream at the player’s next progress report."
        action={
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void refresh()}
            isDisabled={sessions.isFetching || devices.isFetching}
          >
            <RotateCw size={14} className={sessions.isFetching ? "animate-spin" : ""} />
            Refresh
          </Button>
        }
      >
        <SettingsCard>
          {active.length === 0 && <SettingsEmpty>No one is playing right now.</SettingsEmpty>}
          {active.map((session) => {
            const title =
              session.parentTitle && session.seasonNumber != null
                ? `${session.parentTitle} S${String(session.seasonNumber).padStart(2, "0")}E${String(session.episodeNumber ?? 0).padStart(2, "0")}`
                : (session.itemTitle ?? "Unknown title");
            const percent =
              session.duration && session.duration > 0
                ? Math.min(100, Math.round((session.position / session.duration) * 100))
                : 0;
            return (
              <div key={session.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                      <span
                        aria-hidden
                        className={cx(
                          "h-2 w-2 shrink-0 rounded-full",
                          session.paused ? "bg-warning" : "bg-success",
                        )}
                      />
                      <span className="truncate">{title}</span>
                    </p>
                    <p
                      className="mt-0.5 truncate text-[12px] text-muted"
                      title={session.client ?? undefined}
                    >
                      {session.username} on {session.deviceName ?? "an unknown device"}
                      {session.ip ? `, ${session.ip}` : ""}
                      {` · ${session.status === "paused" ? "Paused" : "Playing"}, updated ${relativeSessionTime(session.updatedAt)}`}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={() => stop.mutate(session.id)}
                    isDisabled={stop.isPending}
                  >
                    <Square size={12} />
                    Stop
                  </Button>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <ProgressBar
                    aria-label="Session progress"
                    value={percent}
                    className="min-w-0 flex-1"
                  >
                    <ProgressBar.Track className="h-1.5 overflow-hidden rounded-full bg-border/70">
                      <ProgressBar.Fill className="rounded-full bg-foreground/70" />
                    </ProgressBar.Track>
                  </ProgressBar>
                  <span className="shrink-0 text-[12px] tabular-nums text-muted">
                    {formatSessionTime(session.position)} /{" "}
                    {session.duration ? formatSessionTime(session.duration) : "—"}
                  </span>
                </div>
              </div>
            );
          })}
          {recent.length > 0 && (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-[12px] font-medium text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
                Recently ended ({recent.length})
                <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
              </summary>
              {recent.slice(0, 12).map((session) => (
                <SettingsItem
                  key={session.id}
                  title={session.parentTitle ?? session.itemTitle ?? "Unknown title"}
                  meta={`${session.username} on ${session.deviceName ?? "an unknown device"}`}
                  actions={
                    <span className="text-[12px] text-muted">
                      {relativeSessionTime(session.updatedAt)}
                    </span>
                  }
                />
              ))}
            </details>
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Signed-in devices"
        description="Every user’s devices. Revoking signs one out immediately."
      >
        <SettingsCard>
          {paired.length === 0 && <SettingsEmpty>No devices have signed in yet.</SettingsEmpty>}
          {paired.map((device) => (
            <SettingsItem
              key={device.id}
              leading={
                <SettingsGlyph>
                  {/iphone|ipad|android|phone|mobile/i.test(device.name) ? (
                    <Smartphone />
                  ) : (
                    <Monitor />
                  )}
                </SettingsGlyph>
              }
              title={device.name}
              tags={device.revoked ? <SettingsTag tone="danger">Revoked</SettingsTag> : undefined}
              meta={
                <>
                  {device.username ?? "Unknown user"},{" "}
                  {device.lastSeen ? `seen ${relativeSessionTime(device.lastSeen)}` : "never seen"}
                  {device.lastIp ? `, ${device.lastIp}` : ""}
                </>
              }
              actions={
                device.revoked ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => remove.mutate(device.id)}
                    isDisabled={remove.isPending}
                  >
                    Remove
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={() => setConfirmRevoke(device)}
                    isDisabled={revoke.isPending}
                  >
                    <ShieldOff size={14} /> Revoke
                  </Button>
                )
              }
            />
          ))}
        </SettingsCard>
      </SettingsSection>

      <ConfirmDialog
        isOpen={confirmRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRevoke(null);
        }}
        title={`Revoke ${confirmRevoke?.name ?? ""}?`}
        body="It will need to sign in again."
        confirmLabel="Revoke"
        onConfirm={() => {
          const device = confirmRevoke;
          setConfirmRevoke(null);
          if (device) revoke.mutate(device.id);
        }}
      />
    </>
  );
}

function formatSessionTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${minutes}:${String(secs).padStart(2, "0")}`;
}

function relativeSessionTime(value: string | null | undefined): string {
  if (!value) return "never";
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "unknown";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export function SystemUsage() {
  const [live, setLive] = useState(false);
  const [transferred, setTransferred] = useState(() => getTransferredBytes());
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const refreshingRef = useRef(false);
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { downlink?: number; effectiveType?: string; rtt?: number };
  };
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  };
  const refresh = useCallback(async (_sample = true) => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      setTransferred(getTransferredBytes());
      setNow(Date.now());
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    if (!live) return;
    let timer: number | undefined;
    let usageTimer: number | undefined;
    const schedule = () => {
      if (timer !== undefined) window.clearInterval(timer);
      if (usageTimer !== undefined) window.clearInterval(usageTimer);
      timer = document.hidden ? undefined : window.setInterval(() => void refresh(false), 1000);
      usageTimer = document.hidden ? undefined : window.setInterval(() => void refresh(true), 5000);
    };
    const onVisibilityChange = () => {
      schedule();
      if (!document.hidden) void refresh(true);
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      if (usageTimer !== undefined) window.clearInterval(usageTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [live, refresh]);
  const memory = perf.memory;
  const fmtBytes = (bytes: number) =>
    bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return (
    <SettingsSection
      title="This browser"
      description={`What this browser can see. ${refreshing ? "Refreshing…" : `Updated ${new Date(now).toLocaleTimeString()}`}`}
      action={
        <>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void refresh()}
            isDisabled={refreshing}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            variant={live ? "primary" : "secondary"}
            aria-pressed={live}
            onPress={() => setLive((value) => !value)}
          >
            {live ? "Live" : "Go live"}
          </Button>
        </>
      }
    >
      <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-[1.25rem] bg-border/45 sm:grid-cols-2 lg:grid-cols-4">
        <UsageMetric
          title="CPU"
          value={`${navigator.hardwareConcurrency || "—"} cores`}
          detail="Live load is not exposed"
        />
        <UsageMetric
          title="Memory"
          value={
            memory
              ? `${fmtBytes(memory.usedJSHeapSize)} heap`
              : nav.deviceMemory
                ? `~${nav.deviceMemory} GB`
                : "Unavailable"
          }
          detail={memory && nav.deviceMemory ? `Device ~${nav.deviceMemory} GB` : "Device estimate"}
        />
        <UsageMetric
          title="Network"
          value={nav.connection?.effectiveType ?? "Unavailable"}
          detail={
            nav.connection?.downlink
              ? `~${nav.connection.downlink} Mbps, ${nav.connection.rtt ?? "—"} ms`
              : "Throughput is not exposed"
          }
        />
        <UsageMetric
          title="Page data"
          value={fmtBytes(transferred)}
          detail="Transferred in this tab"
        />
      </dl>
    </SettingsSection>
  );
}

function getTransferredBytes() {
  return (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).reduce(
    (sum, entry) => sum + (entry.transferSize || 0),
    0,
  );
}

function UsageMetric({ title, value, detail }: { title: string; value: string; detail: string }) {
  return (
    <div className="bg-surface px-5 py-4">
      <dt className="text-[12px] font-medium text-muted">{title}</dt>
      <dd
        className="mt-1.5 truncate text-[20px] font-bold tracking-[-0.03em] text-foreground"
        title={value}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-[12px] text-muted">{detail}</dd>
    </div>
  );
}
