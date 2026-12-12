/// Unified settings dashboard. Personal account, playback, device, and
/// appearance controls sit beside server management, so people stop bouncing
/// between a phone-sized account page and a separate admin screen.
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@heroui/react";
import { Plus, UserPlus } from "@keyline-icons/react";
import { accountRequest, getSignedInUser, type AccountUser, type AuthDevice } from "@/auth";
import { getClientRuntime } from "@/runtime-config";
import { queries } from "@/queries";
import { cx } from "@/lib/cx";
import { Page } from "@/components/page";
import { OverviewPanel } from "@/components/settings/overview";
import { AccountPanel } from "@/components/settings/account-panel";
import { AppearancePanel } from "@/components/settings/appearance-panel";
import { DevicesPanel } from "@/components/settings/devices-panel";
import { PlaybackPanel } from "@/components/settings/playback-panel";
import { LibrariesPanel } from "@/components/server/libraries-panel";
import { MatchesPanel } from "@/components/server/matches-panel";
import { ServerPreferencesPanel, type ServerSection } from "@/components/server/preferences-panel";
import { UserManagement } from "@/components/user-management";

type NavItem = { key: string; label: string };

const PERSONAL_TABS = [
  { key: "overview", label: "Overview" },
  { key: "account", label: "Account" },
  { key: "playback", label: "Playback" },
  { key: "devices", label: "Devices" },
  { key: "appearance", label: "Appearance" },
] as const;

const MANAGE_TABS = [
  { key: "libraries", label: "Libraries" },
  { key: "matches", label: "Fix matches" },
  { key: "users", label: "Users" },
] as const;

const SERVER_TABS = [
  { key: "general", label: "General" },
  { key: "metadata", label: "Metadata" },
  { key: "network", label: "Network" },
  { key: "offline", label: "Offline library" },
  { key: "maintenance", label: "Maintenance" },
] as const satisfies ReadonlyArray<{ key: ServerSection; label: string }>;

type SettingsTab =
  | (typeof PERSONAL_TABS)[number]["key"]
  | (typeof MANAGE_TABS)[number]["key"]
  | (typeof SERVER_TABS)[number]["key"];

const ADMIN_TABS: ReadonlyArray<NavItem> = [...MANAGE_TABS, ...SERVER_TABS];
const ALL_TABS: ReadonlyArray<NavItem> = [...PERSONAL_TABS, ...ADMIN_TABS];
const TAB_KEYS: ReadonlySet<string> = new Set(ALL_TABS.map((tab) => tab.key));
const SERVER_KEYS: ReadonlySet<string> = new Set(SERVER_TABS.map((tab) => tab.key));

function SettingsRoute() {
  const { tab } = Route.useSearch();
  const me = useQuery<{ user: AccountUser; device: AuthDevice }>({
    queryKey: ["account"],
    queryFn: () => accountRequest<{ user: AccountUser; device: AuthDevice }>("/me"),
  });
  const status = useQuery({
    ...queries.serverStatus(),
    // Only the admin gate matters here. Without a narrowed selection, the
    // uptime field would re-render the entire settings tree on every poll.
    select: (data) => data.adminAvailable,
  });
  const runtime = getClientRuntime();
  const role = me.data?.user.role ?? getSignedInUser()?.role;
  const admin = role === "admin" && (status.data ?? runtime.canManageServer);

  const settings = useQuery({ ...queries.settings(), enabled: admin });
  const [creatingUser, setCreatingUser] = useState(false);
  // Hide pages whose settings do not apply to this server.
  const serverTabs = SERVER_TABS.filter(
    (entry) => entry.key !== "network" || !settings.data?.settings.localOnly,
  );

  const adminTab = ADMIN_TABS.some((entry) => entry.key === tab);
  const effectiveTab: SettingsTab = adminTab && !admin ? "overview" : tab;
  const title = ALL_TABS.find((entry) => entry.key === effectiveTab)?.label ?? "Settings";
  const headerAction =
    effectiveTab === "libraries" ? (
      <Link to="/add-library" className={buttonVariants({ size: "sm", variant: "primary" })}>
        <Plus size={14} />
        Add library
      </Link>
    ) : effectiveTab === "users" && admin ? (
      <Button size="sm" variant="primary" onPress={() => setCreatingUser(true)}>
        <UserPlus size={14} />
        New user
      </Button>
    ) : null;
  const groups: Array<{ title: string; items: ReadonlyArray<NavItem> }> = [
    { title: "Personal", items: PERSONAL_TABS },
    ...(admin
      ? [
          { title: "Manage", items: MANAGE_TABS },
          { title: "Server", items: serverTabs },
        ]
      : []),
  ];

  return (
    <Page className="pt-4 sm:pt-8">
      {/* Small screens: one scrolling row of sections, groups split by a rule. */}
      <nav
        className="-mx-4 mb-6 flex items-center gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
        aria-label="Settings sections"
      >
        {groups.map((group, index) => (
          <div key={group.title} className="flex shrink-0 items-center gap-1">
            {index > 0 && <span aria-hidden className="mx-2 h-4 w-px bg-border" />}
            {group.items.map((entry) => (
              <NavLink key={entry.key} entry={entry} active={effectiveTab === entry.key} compact />
            ))}
          </div>
        ))}
      </nav>

      <div className="grid gap-10 lg:grid-cols-[12rem_minmax(0,1fr)] xl:gap-14">
        <aside className="hidden lg:block">
          <nav className="sticky top-[5.75rem] space-y-7" aria-label="Settings sections">
            {groups.map((group) => (
              <div key={group.title}>
                <p className="mb-2 px-3 text-[13px] font-bold tracking-[-0.01em] text-foreground">
                  {group.title}
                </p>
                <ul className="ml-3 border-l border-border/70">
                  {group.items.map((entry) => (
                    <li key={entry.key}>
                      <NavLink entry={entry} active={effectiveTab === entry.key} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <section key={effectiveTab} className="page-enter min-w-0" aria-label={title}>
          <header className="mb-10 flex flex-wrap items-end justify-between gap-x-4 gap-y-4">
            <h1 className="font-sans text-[2.25rem] font-extrabold leading-none tracking-[-0.045em] text-foreground sm:text-[2.75rem]">
              {title}
            </h1>
            {headerAction && <div className="flex shrink-0 items-center gap-2">{headerAction}</div>}
          </header>

          {effectiveTab === "overview" && <OverviewPanel admin={admin} />}
          {effectiveTab === "account" && <AccountPanel admin={admin} />}
          {effectiveTab === "playback" && <PlaybackPanel admin={admin} />}
          {effectiveTab === "devices" && <DevicesPanel />}
          {effectiveTab === "appearance" && <AppearancePanel />}
          {effectiveTab === "libraries" && <LibrariesPanel />}
          {effectiveTab === "matches" && <MatchesPanel />}
          {effectiveTab === "users" && (
            <UserManagement creating={creatingUser} onCreatingChange={setCreatingUser} />
          )}
          {SERVER_KEYS.has(effectiveTab) && (
            <ServerPreferencesPanel section={effectiveTab as ServerSection} />
          )}
        </section>
      </div>
    </Page>
  );
}

function NavLink({
  entry,
  active,
  compact = false,
}: {
  entry: NavItem;
  active: boolean;
  compact?: boolean;
}) {
  return (
    <Link
      to="/settings"
      search={{ tab: entry.key as SettingsTab }}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex items-center text-[14px] transition-colors duration-150",
        compact
          ? cx(
              "h-8 shrink-0 rounded-full px-3.5",
              active
                ? "bg-foreground font-semibold text-background"
                : "font-medium text-muted hover:text-foreground",
            )
          : cx(
              "-ml-px h-8 border-l-2 pl-4 pr-2",
              active
                ? "border-foreground font-semibold text-foreground"
                : "border-transparent font-medium text-foreground/60 hover:border-border hover:text-foreground",
            ),
      )}
    >
      {entry.label}
    </Link>
  );
}

export const Route = createFileRoute("/settings")({
  component: SettingsRoute,
  validateSearch: (search: Record<string, unknown>): { tab: SettingsTab } => {
    const raw = String(search.tab ?? "overview");
    // Legacy tabs keep old bookmarks working.
    const mapped =
      raw === "review"
        ? "matches"
        : raw === "settings" || raw === "server"
          ? "general"
          : raw === "logs" || raw === "transcoder"
            ? "maintenance"
            : raw;
    return { tab: (TAB_KEYS.has(mapped) ? mapped : "overview") as SettingsTab };
  },
});
