/// Settings dashboard landing page: identity, catalog snapshot, device summary,
/// and the actions people actually reach for.
///
/// Every block uses the same panel radius and one header rhythm. The catalog
/// numbers stand alone, libraries take the full width, and the two secondary
/// panels share an equal row so nothing is squeezed into a narrow column.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Skeleton } from "@heroui/react";
import {
  ArrowUpRight,
  Camera,
  Captions,
  ChevronRight,
  Film,
  FolderOpen,
  Library,
  MonitorSmartphone,
  Plus,
  ScanLine,
  Server,
  Sparkles,
  Tv,
} from "lucide-react";
import { accountRequest, listDevices, type AccountUser, type AuthDevice } from "@/auth";
import { queries } from "@/queries";
import type { LibraryItem } from "@/client";
import { cx } from "@/lib/cx";
import { UserAvatar } from "@/components/user-avatar";
import { getConfiguredServerBase, getServerCandidates } from "@/server-config";

interface MeResponse {
  user: AccountUser;
  device: AuthDevice;
}

export function OverviewPanel({ admin }: { admin: boolean }) {
  const me = useQuery<MeResponse>({
    queryKey: ["account"],
    queryFn: () => accountRequest<MeResponse>("/me"),
  });
  const libraries = useQuery(queries.libraries());
  const devices = useQuery({ queryKey: ["my-devices"], queryFn: listDevices });

  const libraryList = libraries.data ?? [];
  const movies = libraryList.filter((library) => library.type === "movies");
  const shows = libraryList.filter((library) => library.type === "tv" || library.type === "anime");
  const movieTitles = sumCount(movies, "items");
  const showTitles = sumCount(shows, "items");
  const activeDevices = (devices.data ?? []).filter((device) => !device.revoked).length;

  return (
    <div className="space-y-4">
      <ProfileBanner me={me.data} admin={admin} />

      <section className="rounded-xl border border-border bg-surface grid grid-cols-2 gap-px overflow-hidden bg-border xl:grid-cols-4">
        <StatTile label="Movies" value={movieTitles} />
        <StatTile label="TV shows" value={showTitles} />
        <StatTile label="Libraries" value={libraryList.length} />
        <StatTile label="Devices" value={activeDevices} />
      </section>

      <ServerConnection />

      <LibrarySnapshot libraries={libraryList} admin={admin} loading={libraries.isLoading} />

      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <QuickActions admin={admin} />
        <ServerHealth admin={admin} />
      </div>
    </div>
  );
}

function ProfileBanner({
  me,
  admin,
}: {
  me?: MeResponse;
  admin: boolean;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface relative overflow-hidden p-4 sm:p-5">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[radial-gradient(ellipse_at_top_right,color-mix(in_oklab,var(--accent)_12%,transparent),transparent_68%)]"
      />

      <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div className="flex min-w-0 items-center gap-4">
          <Link
            to="/settings"
            search={{ tab: "account" }}
            aria-label="Change profile photo"
            title="Change profile photo"
            className="group/avatar relative shrink-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <UserAvatar user={me?.user} size={54} className="rounded-2xl" />
            <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/50 text-white opacity-0 transition-opacity duration-150 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100">
              <Camera size={15} />
            </span>
          </Link>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-sans text-xl font-extrabold tracking-[-0.035em] text-foreground">
                {me?.user.username ?? "Your account"}
              </h2>
              <span className="text-[10.5px] font-medium text-muted">
                {me?.user.role === "admin" ? "Administrator" : "Viewer"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:ml-auto lg:shrink-0">
          <Link
            to="/settings"
            search={{ tab: "devices" }}
            className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-background/45 px-3 text-[11px] font-semibold text-foreground transition-[background-color,transform] duration-150 hover:bg-surface-secondary active:scale-[0.97] sm:flex-none"
          >
            <MonitorSmartphone size={13} />
            Pair a device
          </Link>
          {admin && (
            <Link
              to="/add-library"
              className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-foreground px-3 text-[11px] font-semibold text-background transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.97] sm:flex-none"
            >
              <Plus size={13} />
              Add library
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Which Flux server this app talks to, with one button to switch or add
 * another. The full server picker opens only when someone asks for it, so it
 * no longer needs its own button in the top bar.
 */
function ServerConnection() {
  const base = getConfiguredServerBase();
  const saved = getServerCandidates();
  let host = base;
  try {
    host = new URL(base, window.location.href).host;
  } catch {
    /* keep the raw value */
  }
  const label = saved.find((candidate) => candidate.url === base)?.label ?? host ?? "This computer";
  const others = saved.filter((candidate) => candidate.url !== base).length;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-surface-secondary text-foreground">
        <Server size={17} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[10.5px] font-semibold text-muted">Connected server</p>
        <p className="mt-0.5 truncate text-[14px] font-bold tracking-[-0.01em] text-foreground">{label}</p>
        <p className="truncate font-mono text-[10.5px] text-muted">
          {host}
          {others > 0 ? ` · ${others} other saved` : ""}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {others > 0 && (
          <Link
            to="/connect"
            className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-background/45 px-3 text-[11px] font-semibold text-foreground transition-[background-color,transform] duration-150 hover:bg-surface-secondary active:scale-[0.97] sm:flex-none"
          >
            Switch server
          </Link>
        )}
        <Link
          to="/connect"
          className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-foreground px-3 text-[11px] font-semibold text-background transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.97] sm:flex-none"
        >
          <Plus size={13} />
          Add a server
        </Link>
      </div>
    </section>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-surface px-4 py-4 sm:px-5">
      <p className="text-[10.5px] font-semibold text-muted">{label}</p>
      <p className="mt-1.5 font-sans text-[1.8rem] font-extrabold leading-none tracking-[-0.05em] text-foreground tabular-nums">
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function LibrarySnapshot({
  libraries,
  admin,
  loading,
}: {
  libraries: LibraryItem[];
  admin: boolean;
  loading: boolean;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <h2 className="text-[13px] font-bold tracking-[-0.01em] text-foreground">Your libraries</h2>
        {admin && (
          <Link
            to="/settings"
            search={{ tab: "libraries" }}
            className="group inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
          >
            Manage
            <ChevronRight size={12} className="transition-transform duration-150 group-hover:translate-x-0.5" />
          </Link>
        )}
      </header>

      {loading ? (
        <div className="space-y-2 border-t border-border/70 p-4">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-12 rounded-lg" />
          ))}
        </div>
      ) : libraries.length === 0 ? (
        <div className="flex flex-col items-start gap-2 border-t border-border/70 px-5 py-7">
          <FolderOpen size={20} className="text-muted" />
          <p className="text-[13px] font-semibold text-foreground">No libraries yet</p>
          {admin && (
            <Link
              to="/add-library"
              className="mt-1 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-secondary px-2.5 py-1.5 text-[10.5px] font-semibold text-foreground transition-colors hover:bg-surface-tertiary"
            >
              <Plus size={12} /> Add a library
            </Link>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-border/50 border-t border-border/70">
          {libraries.map((library) => {
            const Icon = library.type === "movies" ? Film : Tv;
            return (
              <li key={library.id} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-secondary/40 sm:px-5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-surface-secondary text-foreground">
                  <Icon size={14} aria-hidden />
                </span>
                <p className="min-w-0 flex-1 truncate text-[12px] font-semibold text-foreground">{library.name}</p>
                <p className="shrink-0 text-[12px] font-semibold tabular-nums text-foreground">
                  {library.counts.items.toLocaleString()}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function QuickActions({ admin }: { admin: boolean }) {
  const actions = [
    ...(admin
      ? [
          { to: "/settings" as const, search: { tab: "matches" as const }, label: "Fix a match", icon: ScanLine },
          { to: "/settings" as const, search: { tab: "libraries" as const }, label: "Manage libraries", icon: Library },
        ]
      : []),
    { to: "/settings" as const, search: { tab: "playback" as const }, label: "Playback defaults", icon: Captions },
    { to: "/settings" as const, search: { tab: "appearance" as const }, label: "Change appearance", icon: Sparkles },
  ];
  return (
    <section className="rounded-xl border border-border bg-surface flex h-full flex-col overflow-hidden">
      <header className="px-4 py-3.5 sm:px-5">
        <h2 className="text-[13px] font-bold tracking-[-0.01em] text-foreground">Quick actions</h2>
      </header>
      <ul className="border-t border-border/70">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <li key={action.label} className="border-b border-border/45 last:border-b-0">
              <Link
                to={action.to}
                search={action.search}
                className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-secondary/45 sm:px-5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-surface-secondary text-muted transition-colors group-hover:text-foreground">
                  <Icon size={14} aria-hidden />
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-foreground">{action.label}</span>
                <ChevronRight size={13} className="shrink-0 text-muted/40 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ServerHealth({ admin }: { admin: boolean }) {
  const status = useQuery({
    ...queries.serverStatus(),
    select: (data) => ({
      version: data.version,
      uptimeSeconds: data.uptimeSeconds,
      address: data.bind ? `${data.bind}:${data.port}` : null,
      scanRunning: data.scan?.status === "running",
    }),
  });
  const data = status.data;
  return (
    <section className="rounded-xl border border-border bg-surface flex h-full flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-bold tracking-[-0.01em] text-foreground">Server health</h2>
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-muted">
          <span aria-hidden className={cx("h-1.5 w-1.5 rounded-full", data ? "bg-[var(--success)]" : "bg-[var(--warning)]")} />
          {data ? "Online" : "Connecting"}
        </span>
      </div>
      <dl className="mt-4 grid flex-1 grid-cols-2 gap-x-4 gap-y-3.5">
        <HealthItem label="Version" value={data?.version ? `v${data.version}` : "…"} />
        <HealthItem label="Uptime" value={data?.uptimeSeconds != null ? formatUptime(data.uptimeSeconds) : "…"} />
        <HealthItem label="Address" value={data?.address ?? "…"} mono />
        <HealthItem label="Scan" value={data?.scanRunning ? "Running" : "Idle"} />
      </dl>
      {admin && (
        <Link
          to="/settings"
          search={{ tab: "server" }}
          className="group mt-4 inline-flex items-center gap-1 self-start text-[10.5px] font-semibold text-muted transition-colors hover:text-foreground"
        >
          Open server settings
          <ArrowUpRight size={12} className="transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </Link>
      )}
    </section>
  );
}

function HealthItem({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-medium text-muted">{label}</dt>
      <dd className={cx("mt-1 truncate text-[11.5px] font-medium text-foreground", mono && "font-mono text-[10.5px]")}>
        {value}
      </dd>
    </div>
  );
}

function sumCount(libraries: LibraryItem[], key: "items" | "review"): number {
  return libraries.reduce((total, library) => total + (library.counts[key] ?? 0), 0);
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
