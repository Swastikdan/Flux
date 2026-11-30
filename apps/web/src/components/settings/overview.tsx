/// Settings landing page: who you are, what the server holds, and where it
/// runs. The catalog counts lead; libraries and the server share one row on
/// wide screens so the page fills the window instead of stacking narrow cards.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Skeleton, buttonVariants } from "@heroui/react";
import { Camera, ChevronRight, Film, MonitorSmartphone, Plus, Tv } from "lucide-react";
import { accountRequest, listDevices, type AccountUser, type AuthDevice } from "@/auth";
import { queries } from "@/queries";
import type { HomePayload, ItemCard, LibraryItem } from "@/client";
import { cx } from "@/lib/cx";
import { ArtworkImage } from "@/components/artwork-image";
import { UserAvatar } from "@/components/user-avatar";
import { getConfiguredServerBase, getServerCandidates } from "@/server-config";
import { SettingsCard, SettingsEmpty, SettingsGlyph, SettingsItem } from "./section";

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
  const home = useQuery(queries.home());

  const libraryList = libraries.data ?? [];
  const movies = libraryList.filter((library) => library.type === "movies");
  const shows = libraryList.filter((library) => library.type === "tv" || library.type === "anime");
  const activeDevices = (devices.data ?? []).filter((device) => !device.revoked).length;

  return (
    <div className="space-y-4">
      <ProfileBanner me={me.data} admin={admin} posters={wallPosters(home.data)} />

      <dl className="grid grid-cols-4 gap-px overflow-hidden rounded-2xl bg-border/50">
        <StatTile label="Movies" value={sumCount(movies, "items")} />
        <StatTile label="TV shows" value={sumCount(shows, "items")} />
        <StatTile label="Libraries" value={libraryList.length} />
        <StatTile label="Devices" value={activeDevices} />
      </dl>

      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <LibrarySnapshot libraries={libraryList} admin={admin} loading={libraries.isLoading} />
        <ServerCard admin={admin} />
      </div>
    </div>
  );
}

const WALL_POSTERS = 14;
const WALL_PLACEHOLDERS = 8;

/** Up to a row of distinct posters from the viewer's own home shelves. */
function wallPosters(home: HomePayload | undefined): ItemCard[] {
  if (!home) return [];
  const seen = new Set<string>();
  const posters: ItemCard[] = [];
  for (const item of [home.featured, ...home.rows.flatMap((row) => row.items)]) {
    if (!item?.poster || seen.has(item.publicId)) continue;
    seen.add(item.publicId);
    posters.push(item);
    if (posters.length === WALL_POSTERS) break;
  }
  return posters;
}

function ProfileBanner({ me, admin, posters }: { me?: MeResponse; admin: boolean; posters: ItemCard[] }) {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-surface">
      <div aria-hidden className="flex h-52 gap-2.5 overflow-hidden opacity-40 sm:h-64">
        {posters.length > 0
          ? posters.map((item) => (
              <span key={item.publicId} className="relative aspect-[2/3] h-full shrink-0 overflow-hidden rounded-lg">
                <ArtworkImage src={item.poster} kind="poster" sizes="160px" className="h-full w-full object-cover" />
              </span>
            ))
          : Array.from({ length: WALL_PLACEHOLDERS }, (_, index) => (
              <span
                key={index}
                className={cx("aspect-[2/3] h-full shrink-0 rounded-lg", index % 2 ? "bg-surface-secondary" : "bg-surface-tertiary")}
              />
            ))}
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-b from-transparent via-surface/70 to-surface" />

      <div className="relative -mt-24 flex flex-col gap-5 p-5 sm:-mt-28 sm:flex-row sm:items-end sm:p-6">
        <Link
          to="/settings"
          search={{ tab: "account" }}
          aria-label="Change profile photo"
          title="Change profile photo"
          className="group/avatar relative w-fit shrink-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <UserAvatar user={me?.user} size={64} className="rounded-2xl" />
          <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/50 text-white opacity-0 transition-opacity duration-150 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100">
            <Camera size={16} />
          </span>
        </Link>

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[2rem] font-extrabold leading-tight tracking-[-0.045em] text-foreground">
            {me?.user.username ?? "Your account"}
          </h2>
          <p className="mt-1 text-[13px] text-muted">
            {me?.user.role === "admin" ? "Administrator" : "Viewer"}
            {me?.device.name ? ` on ${me.device.name}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/settings" search={{ tab: "devices" }} className={buttonVariants({ size: "sm", variant: "secondary" })}>
            <MonitorSmartphone size={14} />
            Pair a device
          </Link>
          {admin && (
            <Link to="/add-library" className={buttonVariants({ size: "sm", variant: "primary" })}>
              <Plus size={14} />
              Add library
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 bg-surface px-3 py-4 sm:px-6 sm:py-5">
      <dt className="truncate text-[1.25rem] font-medium leading-none tracking-[-0.03em] text-muted sm:text-[1.75rem]">{label}</dt>
      <dd className="text-[1.25rem] font-extrabold leading-none tracking-[-0.03em] text-foreground tabular-nums sm:text-[1.75rem]">
        {value.toLocaleString()}
      </dd>
    </div>
  );
}

function CardHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-4">
      <h2 className="text-[15px] font-bold tracking-[-0.015em] text-foreground">{title}</h2>
      {action}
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
    <SettingsCard>
      <CardHeader
        title="Libraries"
        action={
          admin && libraries.length > 0 ? (
            <Link
              to="/settings"
              search={{ tab: "libraries" }}
              className="group inline-flex items-center gap-1 text-[12px] font-semibold text-muted transition-colors hover:text-foreground"
            >
              Manage
              <ChevronRight size={13} className="transition-transform duration-150 group-hover:translate-x-0.5" />
            </Link>
          ) : undefined
        }
      />
      {loading ? (
        // Same rows as SettingsItem: glyph tile, library name, item count.
        <div aria-hidden>
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex min-h-[4.25rem] items-center gap-4 px-5 py-3.5">
              <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1">
                <Skeleton className="h-3.5 w-36 rounded" />
              </div>
              <Skeleton className="h-3.5 w-10 rounded" />
            </div>
          ))}
        </div>
      ) : libraries.length === 0 ? (
        <SettingsEmpty>
          <span className="flex flex-wrap items-center justify-between gap-3">
            No libraries yet.
            {admin && (
              <Link to="/add-library" className={buttonVariants({ size: "sm", variant: "secondary" })}>
                <Plus size={14} />
                Add library
              </Link>
            )}
          </span>
        </SettingsEmpty>
      ) : (
        libraries.map((library) => (
          <SettingsItem
            key={library.id}
            leading={<SettingsGlyph>{library.type === "movies" ? <Film /> : <Tv />}</SettingsGlyph>}
            title={library.name}
            actions={
              <span className="text-[13px] font-semibold tabular-nums text-foreground">
                {library.counts.items.toLocaleString()}
              </span>
            }
          />
        ))
      )}
    </SettingsCard>
  );
}

/** Which server this app talks to, and whether it is healthy. */
function ServerCard({ admin }: { admin: boolean }) {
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
    <SettingsCard className="flex flex-col">
      <CardHeader
        title="Server"
        action={
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted">
            <span aria-hidden className={cx("h-2 w-2 rounded-full", data ? "bg-success" : "bg-warning")} />
            {data ? "Online" : "Connecting"}
          </span>
        }
      />
      <div className="px-5 py-4">
        <p className="truncate text-[15px] font-semibold text-foreground">{label}</p>
        <p className="truncate text-[12px] text-muted">
          {host}
          {others > 0 ? `, ${others} other saved` : ""}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
          <HealthItem label="Version" value={data?.version ? `v${data.version}` : "…"} />
          <HealthItem label="Uptime" value={data?.uptimeSeconds != null ? formatUptime(data.uptimeSeconds) : "…"} />
          <HealthItem label="Listening on" value={data?.address ?? "…"} />
          <HealthItem label="Scan" value={data?.scanRunning ? "Running" : "Idle"} />
        </dl>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2 px-5 py-3.5">
        <Link to="/connect" className={buttonVariants({ size: "sm", variant: "secondary" })}>
          {others > 0 ? "Switch server" : "Add a server"}
        </Link>
        {admin && (
          <Link to="/settings" search={{ tab: "general" }} className={buttonVariants({ size: "sm", variant: "ghost" })}>
            Server settings
          </Link>
        )}
      </div>
    </SettingsCard>
  );
}

function HealthItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-foreground">{value}</dd>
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
