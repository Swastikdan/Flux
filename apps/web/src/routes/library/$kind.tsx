/// Browse titles first. Discovery shelves follow the filtered catalog.
import { Fragment, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ListBox, Select } from "@heroui/react";
import { ArrowRight, FolderOpen, Plus } from "@keyline-icons/react";
import { queries } from "@/queries";
import { Poster } from "@/components/poster";
import { RankedPoster } from "@/components/ranked-poster";
import { PosterGridSkeleton } from "@/components/skeletons";
import { Row } from "@/components/row";
import { cx } from "@/lib/cx";
import { useScrollEdges } from "@/lib/use-scroll-edges";
import { Page } from "@/components/page";
import { State } from "@/components/state";
import { getSignedInUser } from "@/auth";

const GRID =
  "grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7";

const SORTS = [
  { value: "added", label: "Recently added" },
  { value: "name", label: "Alphabetical" },
  { value: "year", label: "Release year" },
  { value: "rating", label: "Rating" },
  { value: "folder", label: "Folders" },
] as const;

type SortKey = (typeof SORTS)[number]["value"];

function LibraryRoute() {
  const { kind } = useParams({ from: Route.id });
  const { genre, unwatched } = Route.useSearch();
  const [sort, setSort] = useState<SortKey>("added");
  const [visibleLimit, setVisibleLimit] = useState(200);

  const kindIsTv = kind === "tv" || kind === "series";
  const kindIsAll = kind === "all";
  const serverKind = kindIsAll ? undefined : kindIsTv ? "series" : "movie";
  const { data, isLoading, isFetching, isError } = useQuery(
    queries.items({ kind: serverKind, sort: "added", limit: visibleLimit, unwatched, genre }),
  );
  // Share the unfiltered page with the grid so choosing a genre leaves
  // the other choices in place, including on a direct link to a genre.
  const genreSource = useQuery(
    queries.items({ kind: serverKind, sort: "added", limit: visibleLimit, unwatched }),
  );
  const home = useQuery(queries.home());
  // Counts tell the kind switch whether both shelves are worth offering even
  // when only the first page of the catalog has loaded.
  const movieCount = useQuery(queries.items({ kind: "movie", limit: 1 }));
  const showCount = useQuery(queries.items({ kind: "series", limit: 1 }));

  const items = useMemo(
    () => (data?.items ?? []).filter((item) => item.kind === "movie" || item.kind === "series"),
    [data],
  );

  const genreEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of genreSource.data?.items ?? []) {
      if (item.kind !== "movie" && item.kind !== "series") continue;
      for (const name of item.genres) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    if (genre && !counts.has(genre)) counts.set(genre, data?.total ?? 0);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  }, [genreSource.data, genre, data?.total]);

  const genreBar = useRef<HTMLElement>(null);
  const genreEdges = useScrollEdges(genreBar, data && genreEntries);

  // Only offer the kind switch when both shelves have something to show.
  // A lone Movies or TV tab would lead to an empty page with no way back.
  const showKindSwitch = (movieCount.data?.total ?? 0) > 0 && (showCount.data?.total ?? 0) > 0;

  const topRated = useMemo(
    () =>
      [...items]
        .filter((item) => item.rating != null)
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
        .slice(0, 10),
    [items],
  );

  const recentlyAdded = useMemo(() => items.slice(0, 12), [items]);

  const continueItems = useMemo(
    () => home.data?.rows.find((row) => row.key === "continue")?.items ?? [],
    [home.data],
  );

  const sorted = useMemo(() => {
    if (sort === "added") return items;
    const list = [...items];
    if (sort === "folder")
      list.sort(
        (a, b) =>
          (a.libraryFolder ?? "").localeCompare(b.libraryFolder ?? "") ||
          a.name.localeCompare(b.name),
      );
    else if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "year") list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    else if (sort === "rating") list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    return list;
  }, [items, sort]);

  const filtered = useMemo(
    () => (genre ? sorted.filter((item) => item.genres.includes(genre)) : sorted),
    [sorted, genre],
  );

  const status = useQuery({
    ...queries.serverStatus(),
    // Scan state is the only thing this page needs from the polled status.
    // Keeping the rest out of the observer avoids re-rendering the whole grid
    // when only the uptime counter changes.
    select: (data) => data.scan,
  });
  const scan = status.data?.status === "running" ? status.data : null;

  if (isLoading && !data) {
    return (
      <Page>
        <div className="mb-6 flex items-center justify-between" aria-hidden>
          <div className="skeleton h-9 w-32 rounded-md" />
          <div className="skeleton h-9 w-40 rounded-xl" />
        </div>
        <div className="skeleton mb-6 h-8 w-3/4 rounded-md" aria-hidden />
        <PosterGridSkeleton columns={GRID} count={12} />
      </Page>
    );
  }

  if (isError) {
    return (
      <Page>
        <State
          icon={FolderOpen}
          title="Couldn't load the library"
          body="Is Flux running on this machine?"
        />
      </Page>
    );
  }

  if (data && items.length === 0 && !genre && !unwatched) {
    return (
      <Page>
        <State
          icon={FolderOpen}
          title={
            kindIsAll ? "No titles yet" : `No ${kindIsTv ? "TV shows" : "movies"} in this library`
          }
          body={
            kindIsAll
              ? "Your folders don't contain any movies or episodes Flux recognizes. Add a folder with video files, or rescan after copying some in."
              : "The other titles in your library are still available."
          }
          action={
            kindIsAll ? (
              getSignedInUser()?.role === "admin" ? (
                <Link
                  to="/add-library"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-[11.5px] font-semibold text-accent-foreground transition-colors hover:bg-accent/88"
                >
                  <Plus size={14} aria-hidden />
                  Add a library
                </Link>
              ) : undefined
            ) : (
              <Link
                to="/library/$kind"
                params={{ kind: "all" }}
                className="inline-flex h-9 items-center rounded-full border border-border bg-surface px-4 text-[11.5px] font-semibold text-foreground transition-colors hover:bg-surface-secondary"
              >
                Back to the library
              </Link>
            )
          }
        />
      </Page>
    );
  }

  return (
    <Page className="pt-4 sm:pt-6">
      <div className="space-y-6 pb-10">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-3xl font-extrabold tracking-[-0.04em] sm:text-4xl">
              {kindIsAll ? "Library" : kindIsTv ? "TV shows" : "Movies"}
            </h1>
            <span className="text-sm tabular-nums text-muted" role="status">
              {isFetching
                ? "Updating…"
                : `${(data?.total ?? filtered.length).toLocaleString()} ${data?.total === 1 ? "title" : "titles"}`}
            </span>
          </div>
          {showKindSwitch && (
            <nav className="segmented max-w-full overflow-x-auto" aria-label="Library kind">
              <Link
                to="/library/$kind"
                params={{ kind: "all" }}
                aria-current={kindIsAll ? "page" : undefined}
              >
                All
              </Link>
              <Link
                to="/library/$kind"
                params={{ kind: "movies" }}
                aria-current={!kindIsAll && !kindIsTv ? "page" : undefined}
              >
                Movies
              </Link>
              <Link
                to="/library/$kind"
                params={{ kind: "tv" }}
                aria-current={kindIsTv ? "page" : undefined}
              >
                TV shows
              </Link>
            </nav>
          )}

          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {scan && (
              <span
                className="inline-flex items-center gap-1.5 text-[11.5px] text-muted"
                role="status"
              >
                <span
                  aria-hidden
                  className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-border border-t-accent"
                />
                Scanning {scan.libraryName ?? "libraries"}
              </span>
            )}
            <Link
              to="/library/$kind"
              params={{ kind }}
              search={(previous) => ({ ...previous, unwatched: unwatched ? undefined : true })}
              className={cx(
                "inline-flex h-9 items-center rounded-lg border px-3 text-xs font-semibold transition-colors",
                unwatched
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-surface text-muted hover:text-foreground",
              )}
            >
              Unwatched
            </Link>
            <Select
              aria-label="Sort order"
              selectedKey={sort}
              onSelectionChange={(key) => setSort(String(key) as SortKey)}
              className="w-40 shrink-0"
            >
              <Select.Trigger className="h-9">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {SORTS.map((entry) => (
                    <ListBox.Item key={entry.value} id={entry.value} textValue={entry.label}>
                      {entry.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </header>

        {(genre || genreEntries.length > 0) && (
          <nav
            ref={genreBar}
            aria-label="Genres"
            className={cx(
              "flex items-center gap-5 overflow-x-auto border-b border-border text-sm font-medium whitespace-nowrap",
              genreEdges.left && "mask-l-from-[calc(100%-3rem)]",
              genreEdges.right && "mask-r-from-[calc(100%-3rem)]",
            )}
          >
            {[{ name: "", count: null }, ...genreEntries].map(({ name, count }) => {
              const selected = (genre ?? "") === name;
              return (
                <Link
                  key={name}
                  to="/library/$kind"
                  params={{ kind }}
                  search={{ genre: name || undefined, unwatched }}
                  activeOptions={{ exact: true }}
                  aria-current={selected ? "page" : undefined}
                  className={cx(
                    "inline-flex shrink-0 items-baseline gap-1.5 border-b-2 py-3 focus-visible:outline-offset-[-2px]",
                    selected
                      ? "border-foreground font-semibold text-foreground"
                      : "border-transparent text-muted hover:border-foreground/40 hover:text-foreground",
                  )}
                >
                  {name || "All genres"}
                  {count !== null && (
                    <span className="text-xs tabular-nums">{count.toLocaleString()}</span>
                  )}
                </Link>
              );
            })}
          </nav>
        )}

        <section id="all-titles" aria-label={genre || "All titles"} className="scroll-mt-24">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-border/60 p-8 text-center text-[13px] text-muted">
              No titles match this filter.
            </div>
          ) : (
            <>
              <div
                className={cx(
                  "grid transition-opacity duration-150",
                  GRID,
                  isFetching && "opacity-70",
                )}
              >
                {filtered.map((item, index) => (
                  <Fragment key={item.id}>
                    {sort === "folder" &&
                      (index === 0 ||
                        filtered[index - 1]?.libraryFolder !== item.libraryFolder) && (
                        <h2 className="col-span-full text-lg font-semibold">
                          {item.libraryFolder || "Library"}
                        </h2>
                      )}
                    <Poster
                      item={item}
                      sizes="(min-width: 1536px) 225px, (min-width: 1024px) 20vw, (min-width: 768px) 25vw, (min-width: 640px) 33vw, 50vw"
                      className="aspect-[2/3] h-auto w-full"
                    />
                  </Fragment>
                ))}
              </div>
              {(data?.total ?? filtered.length) > filtered.length && (
                <div className="mt-8 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((current) => current + 200)}
                    disabled={isFetching}
                    className="rounded-full border border-border bg-surface px-5 py-2 text-[11.5px] font-semibold text-foreground transition-colors hover:bg-surface-secondary disabled:opacity-50"
                  >
                    {isFetching
                      ? "Loading…"
                      : `Load more (${((data?.total ?? 0) - filtered.length).toLocaleString()} remaining)`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
        {!genre && !unwatched && topRated.length === 10 && (
          <section aria-labelledby="library-top-ten" className="min-w-0">
            <div className="mb-3.5 flex items-end justify-between gap-4">
              <h2
                id="library-top-ten"
                className="inline-flex items-center gap-2 font-sans text-[17px] font-bold tracking-[-0.025em] text-foreground sm:text-[19px]"
              >
                Top 10 in your library
              </h2>
            </div>
            <div className="scroll-smooth [scroll-snap-type:x_proximity] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:snap-start flex items-start gap-2 overflow-x-auto pb-1 sm:gap-3">
              {topRated.map((item, index) => (
                <RankedPoster key={item.id} item={item} rank={index + 1} />
              ))}
            </div>
          </section>
        )}

        {!genre && !unwatched && continueItems.length > 0 && (
          <Row title="Continue watching" items={continueItems} wide directPlay />
        )}

        {!genre && !unwatched && items.length > recentlyAdded.length && sort !== "added" && (
          <Row
            title="Recently added"
            items={recentlyAdded}
            action={
              <a
                href="#all-titles"
                className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-secondary/60 px-3 py-1.5 text-[11px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
              >
                See all
                <ArrowRight
                  size={12}
                  className="transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden
                />
              </a>
            }
          />
        )}
      </div>
    </Page>
  );
}

export const Route = createFileRoute("/library/$kind")({
  validateSearch: (search: Record<string, unknown>): { genre?: string; unwatched?: boolean } => ({
    genre: typeof search.genre === "string" && search.genre.trim() ? search.genre : undefined,
    unwatched: search.unwatched === true || search.unwatched === "true" ? true : undefined,
  }),
  component: LibraryRoute,
});
