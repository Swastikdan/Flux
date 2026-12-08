import { getSignedInUser } from "@/auth";
/// Home: one featured carousel, then the shelves that matter.
import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpDown, FolderPlus } from "@keyline-icons/react";
import { queries } from "@/queries";
import { Row } from "@/components/row";
import { HomeHero } from "@/components/home-hero";
import { Button, Dropdown } from "@heroui/react";
import { Page } from "@/components/page";
import { HomeHeroSkeleton, RowSkeleton } from "@/components/skeletons";
import { State } from "@/components/state";
import type { ItemCard } from "@/client";

const ROW_META: Record<
  string,
  { viewAll?: "movies" | "tv"; list?: "watchlist" | "favorites" }
> = {
  "recent-movies": { viewAll: "movies" },
  "recent-shows": { viewAll: "tv" },
  watchlist: { list: "watchlist" },
  favorites: { list: "favorites" },
};

function HomeSkeleton() {
  // Same frame as the loaded page: the bleed hero under the top bar, then
  // Continue watching (landscape) and two poster shelves with "See all".
  return (
    <Page className="!pt-0">
      <div className="space-y-3 pb-8 sm:space-y-4">
        <HomeHeroSkeleton />
        <div className="space-y-8 sm:space-y-9">
          <RowSkeleton wide action titleWidth="w-40" count={6} />
          <RowSkeleton action titleWidth="w-36" />
          <RowSkeleton action titleWidth="w-32" />
        </div>
      </div>
    </Page>
  );
}

function HomeRoute() {
  const navigate = useNavigate();
  const [continueSort, setContinueSort] = useState<"recent" | "title">("recent");
  const status = useQuery({
    ...queries.serverStatus(),
    select: (data) => ({
      setupComplete: data.setupComplete,
      adminAvailable: data.adminAvailable,
    }),
  });
  const { data, isLoading, isError } = useQuery(queries.home());

  // The server's featured title leads the carousel; the recently-added rows
  // fill the remaining slides. Episodes, continue-watching and the watchlist
  // stay in their own rows: including watchlist/favorites here would reorder
  // the carousel whenever someone toggles a flag, which looks like the hero
  // jumping to a different title. A title only appears once.
  const featuredItems = useMemo(() => {
    if (!data) return [] as ItemCard[];
    const list: ItemCard[] = [];
    const seen = new Set<string>();
    const add = (item: ItemCard) => {
      if (item.kind !== "movie" && item.kind !== "series") return;
      if (seen.has(item.publicId)) return;
      seen.add(item.publicId);
      list.push(item);
    };
    if (data.featured) add(data.featured);
    for (const row of data.rows) {
      if (row.key !== "recent-movies" && row.key !== "recent-shows") continue;
      for (const item of row.items) {
        add(item);
        if (list.length >= 6) break;
      }
      if (list.length >= 6) break;
    }
    return list;
  }, [data]);

  useEffect(() => {
    if (status.data && !status.data.setupComplete && status.data.adminAvailable) {
      void navigate({ to: "/setup", replace: true });
    }
  }, [status.data, navigate]);

  if (status.isLoading || (status.data && !status.data.setupComplete && status.data.adminAvailable) || isLoading) {
    return <HomeSkeleton />;
  }
  if (isError) {
    return (
      <Page>
        <State
          icon={FolderPlus}
          title="Home failed to load"
          body="The server didn't answer. Is Flux running?"
          action={
            <Link to="/connect">
              <Button>
                Choose a server
              </Button>
            </Link>
          }
        />
      </Page>
    );
  }
  if (!data) return null;

  const rows = data.rows;
  const empty = rows.length === 0 && !data.featured;
  const administrator = getSignedInUser()?.role === "admin";

  return (
    <Page className="!pt-0">
      {empty ? (
        <State
          icon={FolderPlus}
          title={administrator ? "Welcome to Flux" : "No titles shared yet"}
          body={
            administrator
              ? "Add your movie and TV folders to build your library."
              : "Your administrator can share libraries, folders, or individual titles with your account."
          }
          action={
            administrator && (
              <Link to="/add-library">
                <Button>Add a library</Button>
              </Link>
            )
          }
        />
      ) : (
        <div className="space-y-3 pb-8 sm:space-y-4">
          {featuredItems.length > 0 && <HomeHero items={featuredItems} />}

          <div className="space-y-8 sm:space-y-9">
            {rows.map((row) => {
              const meta = ROW_META[row.key];
              const items =
                row.key === "continue" && continueSort === "title"
                  ? [...row.items].sort((a, b) => a.name.localeCompare(b.name))
                  : row.items;
              const action =
                row.key === "continue" ? (
                  <Dropdown>
                    <Dropdown.Trigger className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary/60 px-3 py-1.5 text-[11px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground">
                      <ArrowUpDown size={12} aria-hidden />
                      {continueSort === "title" ? "A–Z" : "Recently watched"}
                    </Dropdown.Trigger>
                    <Dropdown.Popover placement="bottom end">
                      <Dropdown.Menu onAction={(key) => setContinueSort(key as "recent" | "title")}>
                        <Dropdown.Item id="recent" textValue="Recently watched">
                          Recently watched
                        </Dropdown.Item>
                        <Dropdown.Item id="title" textValue="A–Z">
                          A–Z
                        </Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                ) : meta?.viewAll ? (
                  <Link
                    to="/library/$kind"
                    params={{ kind: meta.viewAll }}
                    className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary/60 px-3 py-1.5 text-[11px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
                  >
                    See all
                    <ArrowRight
                      size={12}
                      className="transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </Link>
                ) : meta?.list ? (
                  <Link
                    to="/list/$kind"
                    params={{ kind: meta.list }}
                    className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary/60 px-3 py-1.5 text-[11px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
                  >
                    See all
                    <ArrowRight
                      size={12}
                      className="transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </Link>
                ) : undefined;
              return (
                <Row
                  key={row.key}
                  id={row.key === "continue" ? "continue-watching" : undefined}
                  title={row.title}
                  items={items}
                  directPlay={row.key === "continue" || row.key === "next"}
                  wide={row.key === "continue" || row.key === "next"}
                  action={action}
                />
              );
            })}
          </div>
        </div>
      )}
    </Page>
  );
}

export const Route = createFileRoute("/")({ component: HomeRoute });
