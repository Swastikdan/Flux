/// Top navigation keeps the page context on the left, the main shelves
/// centered, and Search and Settings on the right. The bar floats over
/// the Home hero when present and switches to a solid bar after the first
/// scroll.
import { useEffect, useState, type ComponentType } from "react";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Home,
  LibraryBig as Library,
  Search,
  Layers as FolderHeart,
  Clock3,
  Settings,
  type IconProps,
} from "@keyline-icons/react";
import { useTheme } from "@/lib/use-theme";
import { queries } from "@/queries";
import { cx } from "@/lib/cx";
import { BackButton } from "@/components/back-button";

function resolvePageTitle(
  pathname: string,
  titleDataName?: string | null,
  libraries?: { id: number; name: string; type: string }[] | null,
): string {
  if (pathname.startsWith("/title/")) {
    return titleDataName || "";
  }
  if (pathname === "/library/movies") return "Movies";
  if (pathname === "/library/tv" || pathname === "/library/series") return "TV shows";
  if (pathname === "/library/all") return "Library";
  if (pathname.startsWith("/library/")) {
    const rawKind = pathname.replace("/library/", "");
    const matchingLib = libraries?.find(
      (l) =>
        String(l.id) === rawKind ||
        l.type === rawKind ||
        l.name.toLowerCase() === rawKind.toLowerCase(),
    );
    if (matchingLib) return matchingLib.name;
    return rawKind.charAt(0).toUpperCase() + rawKind.slice(1);
  }
  if (pathname.startsWith("/search")) return "Search";
  if (pathname.startsWith("/collections")) return "Collections";
  if (pathname.startsWith("/list/")) {
    const kind = pathname.replace("/list/", "");
    if (kind === "watchlist") return "Watchlist";
    if (kind === "favorites") return "Favorites";
    if (kind === "hidden") return "Hidden titles";
    return kind.charAt(0).toUpperCase() + kind.slice(1);
  }
  if (pathname.startsWith("/history")) return "History";
  if (pathname.startsWith("/person/")) return "Cast";
  if (pathname.startsWith("/settings")) return "Settings";
  if (pathname.startsWith("/admin")) return "Settings";
  if (pathname.startsWith("/account")) return "Settings";
  if (pathname.startsWith("/add-library")) return "Add a library";
  if (pathname.startsWith("/setup")) return "Setup";
  if (pathname.startsWith("/connect")) return "Server";
  if (pathname.startsWith("/watch")) return titleDataName || "Now playing";
  return "";
}

const NAV_LINKS = [
  { to: "/" as const, label: "Home", icon: Home, exact: true },
  {
    to: "/library/$kind" as const,
    label: "Library",
    icon: Library,
    params: { kind: "all" as const },
    exact: false,
  },
  { to: "/collections" as const, label: "Collections", icon: FolderHeart, exact: false },
  { to: "/history" as const, label: "History", icon: Clock3, exact: false },
];

export function TopNav() {
  const [scrolled, setScrolled] = useState(false);
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isHome = pathname === "/";
  // Only float over Home when its hero carousel is actually rendered; an empty
  // library has no dark artwork behind the bar.
  const { data: hasHero = false } = useQuery({
    ...queries.home(),
    enabled: isHome,
    select: (home) =>
      home.featured != null ||
      home.rows.some(
        (row) =>
          (row.key === "recent-movies" || row.key === "recent-shows") && row.items.length > 0,
      ),
  });
  const { resolved } = useTheme();
  const overHero = resolved === "dark" && isHome && hasHero && !scrolled;

  const { data: libraries } = useQuery(queries.libraries());

  const titleMatch = pathname.match(/^\/title\/([^/?#]+)/);
  const titleId = titleMatch ? titleMatch[1] : null;
  const { data: titleData } = useQuery({
    ...queries.title(titleId ?? ""),
    enabled: !!titleId,
  });

  const pageTitle = resolvePageTitle(pathname, titleData?.item?.name, libraries);

  const handleBack = () => {
    if (window.history.length > 1) {
      router.history.back();
    } else {
      void router.navigate({ to: "/" });
    }
  };

  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} · Flux` : "Flux · Personal Media";
  }, [pageTitle]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Search is the shortcut people reach for most on a keyboard. The header
  // carries a single icon now; the search screen owns the full field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (pathname.startsWith("/search")) {
        document
          .querySelector<HTMLInputElement>('input[aria-label="Search your films and shows"]')
          ?.focus();
        return;
      }
      void navigate({ to: "/search" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, pathname]);

  const noDrag = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

  return (
    <header
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      className={cx(
        "sticky top-0 z-40 select-none",
        "transition-[background-color,border-color] duration-300 ease-out",
        overHero ? "bg-transparent" : "bg-background/92 backdrop-blur-xl",
      )}
    >
      <div
        className={cx(
          "relative mx-auto flex h-[var(--app-topbar-height)] max-w-[var(--app-max)] items-center gap-2 px-[var(--app-gutter)]",
        )}
      >
        <div style={noDrag} className="flex min-w-0 flex-1 items-center">
          {isHome ? (
            <Link
              to="/"
              aria-label="Flux home"
              className="group flex min-w-0 items-center gap-2.5 rounded-lg p-1 transition-transform active:scale-95"
            >
              <img src="/icon.svg" alt="" className="size-7 shrink-0" />
              <span
                className={cx(
                  "font-sans text-[18px] font-black tracking-[-0.02em]",
                  overHero ? "text-white" : "text-foreground",
                )}
              >
                Flux
              </span>
            </Link>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <BackButton
                onClick={handleBack}
                label="Back to previous page"
                className="rounded-full text-foreground hover:bg-foreground/12"
              />
              <span
                title={pageTitle}
                className="truncate font-sans text-sm font-bold tracking-[-0.02em] text-foreground sm:text-[17px]"
              >
                {pageTitle || "Flux"}
              </span>
            </div>
          )}
        </div>

        <nav
          style={noDrag}
          className={cx("topnav-tabs hidden shrink-0 items-center gap-[3px] lg:flex")}
          aria-label="Main navigation"
        >
          {NAV_LINKS.map((link) => {
            const active = link.exact
              ? pathname === link.to
              : link.to === "/library/$kind"
                ? pathname.startsWith("/library")
                : pathname.startsWith(link.to);
            return (
              <Link
                key={link.label}
                to={link.to}
                params={"params" in link ? link.params : undefined}
                {...navPillProps(link.label, link.icon, active, overHero)}
              />
            );
          })}
        </nav>

        <div style={noDrag} className="flex min-w-0 flex-1 items-center justify-end gap-[3px]">
          <Link
            to="/search"
            aria-keyshortcuts="Meta+K"
            {...navPillProps(
              "Search",
              Search,
              pathname.startsWith("/search"),
              overHero,
              "Search (⌘K)",
            )}
          />
          <Link
            to="/settings"
            search={{ tab: "overview" }}
            {...navPillProps(
              "Settings",
              Settings,
              ["/settings", "/admin", "/account"].some((p) => pathname.startsWith(p)),
              overHero,
            )}
          />
        </div>
      </div>
    </header>
  );
}

/** One nav pill, shared by the shelves and the right-hand actions. */
function navPillProps(
  label: string,
  Icon: ComponentType<IconProps>,
  active: boolean,
  overHero: boolean,
  title = label,
) {
  return {
    "aria-current": active ? ("page" as const) : undefined,
    "aria-label": label,
    title,
    "data-selected": active ? "" : undefined,
    className: cx(
      "topnav-tab inline-flex h-9 items-center whitespace-nowrap rounded-full px-3 text-[13px] font-semibold active:scale-[0.94]",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current",
      overHero
        ? active
          ? "bg-white/12 text-white hover:bg-white/16"
          : "text-white/82 hover:bg-white/7 hover:text-white"
        : active
          ? "bg-foreground/12 text-foreground hover:bg-foreground/16"
          : "text-foreground/82 hover:bg-foreground/7 hover:text-foreground",
    ),
    children: (
      <>
        <Icon size={18} strokeWidth={1.8} className="shrink-0" aria-hidden />
        <span className="topnav-tab-label" aria-hidden="true">
          <span className="overflow-hidden">
            <span className="block pl-1.5">{label}</span>
          </span>
        </span>
      </>
    ),
  };
}
