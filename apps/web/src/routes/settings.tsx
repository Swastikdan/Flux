/// Unified settings dashboard. Personal account, playback, device, and
/// appearance controls sit beside server management, so people stop bouncing
/// between a phone-sized account page and a separate admin screen.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { accountRequest, getSignedInUser, type AccountUser, type AuthDevice } from "@/auth";
import { getClientRuntime } from "@/runtime-config";
import { queries } from "@/queries";
import { cx } from "@/lib/cx";
import { Page } from "@/components/page";
import { OverviewPanel } from "@/components/settings/overview";
import {
  AccountPanel,
  AppearancePanel,
  DevicesPanel,
  PlaybackPanel,
} from "@/components/settings/panels";
import {
  LibrariesPanel,
  MatchesPanel,
  ServerPreferencesPanel,
  type ServerSection,
} from "@/components/server/panels";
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
  const admin =
    role === "admin" && (status.data ?? runtime.canManageServer);

  const settings = useQuery({ ...queries.settings(), enabled: admin });
  // Hide pages whose settings do not apply to this server.
  const serverTabs = SERVER_TABS.filter((entry) =>
    entry.key !== "network" || !settings.data?.settings.localOnly,
  );

  const adminTab = ADMIN_TABS.some((entry) => entry.key === tab);
  const effectiveTab: SettingsTab = adminTab && !admin ? "overview" : tab;
  const title = ALL_TABS.find((entry) => entry.key === effectiveTab)?.label ?? "Settings";
  const groups: Array<{ title: string; items: ReadonlyArray<NavItem> }> = [
    { title: "Settings", items: PERSONAL_TABS },
    ...(admin
      ? [
          { title: "Manage", items: MANAGE_TABS },
          { title: "Server", items: serverTabs },
        ]
      : []),
  ];

  return (
    <Page className="pt-4 sm:pt-8">
      {/* Small screens: one scrolling row of sections. */}
      <nav
        className="-mx-4 mb-6 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
        aria-label="Settings sections"
      >
        {groups.flatMap((group) => group.items).map((entry) => (
          <NavLink key={entry.key} entry={entry} active={effectiveTab === entry.key} compact />
        ))}
      </nav>

      <div className="grid gap-10 lg:grid-cols-[12rem_minmax(0,1fr)] xl:gap-16">
        <aside className="hidden lg:block">
          <nav className="sticky top-[5.75rem] space-y-6" aria-label="Settings sections">
            {groups.map((group) => (
              <div key={group.title}>
                <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                  {group.title}
                </p>
                <ul className="space-y-px">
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

        <section key={effectiveTab} className="page-enter min-w-0 max-w-3xl" aria-label={title}>
          <h1 className="mb-8 text-2xl font-bold tracking-[-0.02em] text-foreground">{title}</h1>

          {effectiveTab === "overview" && <OverviewPanel admin={admin} />}
          {effectiveTab === "account" && <AccountPanel admin={admin} />}
          {effectiveTab === "playback" && <PlaybackPanel admin={admin} />}
          {effectiveTab === "devices" && <DevicesPanel />}
          {effectiveTab === "appearance" && <AppearancePanel />}
          {effectiveTab === "libraries" && <LibrariesPanel />}
          {effectiveTab === "matches" && <MatchesPanel />}
          {effectiveTab === "users" && <UserManagement />}
          {SERVER_KEYS.has(effectiveTab) && <ServerPreferencesPanel section={effectiveTab as ServerSection} />}
        </section>
      </div>
    </Page>
  );
}

function NavLink({ entry, active, compact = false }: { entry: NavItem; active: boolean; compact?: boolean }) {
  return (
    <Link
      to="/settings"
      search={{ tab: entry.key as SettingsTab }}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex items-center text-[13px] transition-colors duration-150",
        compact ? "h-8 shrink-0 rounded-full px-3.5" : "h-8 rounded-md px-3",
        active
          ? "bg-surface-secondary font-semibold text-foreground"
          : "font-medium text-muted hover:text-foreground",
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
      raw === "review" ? "matches"
        : raw === "settings" || raw === "server" ? "general"
          : raw === "logs" || raw === "transcoder" ? "maintenance"
            : raw;
    return { tab: (TAB_KEYS.has(mapped) ? mapped : "overview") as SettingsTab };
  },
});
