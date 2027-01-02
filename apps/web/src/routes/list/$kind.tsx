/// Server-backed watchlist, favorites, and hidden-title lists.
import { createFileRoute, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, EyeOff, Heart, RotateCcw } from "@keyline-icons/react";
import { api } from "@/client";
import { queries } from "@/queries";
import { Poster } from "@/components/poster";
import { Page } from "@/components/page";
import { PosterGridSkeleton } from "@/components/skeletons";
import { State } from "@/components/state";

type ListKind = "watchlist" | "favorites" | "hidden";

const META: Record<ListKind, { title: string; emptyTitle: string; empty: string; icon: typeof Bookmark }> = {
  watchlist: {
    title: "Watchlist",
    emptyTitle: "Your watchlist is empty",
    empty: "Add titles from their page to watch later.",
    icon: Bookmark,
  },
  favorites: {
    title: "Favorites",
    emptyTitle: "No favorites yet",
    empty: "Titles you favorite appear here.",
    icon: Heart,
  },
  hidden: {
    title: "Hidden titles",
    emptyTitle: "No hidden titles",
    empty: "Hidden titles stay out of Home and library lists.",
    icon: EyeOff,
  },
};

function ListRoute() {
  const { kind } = useParams({ from: Route.id }) as { kind: ListKind };
  const meta = META[kind] ?? META.watchlist;
  const queryClient = useQueryClient();
  const query = useQuery(
    queries.items({
      watchlist: kind === "watchlist",
      favorite: kind === "favorites",
      hidden: kind === "hidden",
      limit: 1000,
    }),
  );
  const Icon = meta.icon;
  const items = query.data?.items ?? [];

  return (
    <Page className="pt-4 sm:pt-6">
      <header className="pb-6">
        <h1 className="font-sans text-[1.8rem] font-extrabold tracking-[-0.04em] text-foreground">
          {meta.title}
        </h1>
        {query.isLoading && !query.data ? (
          <div className="mt-1.5 flex h-4 items-center" aria-hidden>
            <div className="skeleton h-3 w-16 rounded" />
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-muted">
            {items.length.toLocaleString()} {items.length === 1 ? "title" : "titles"}
          </p>
        )}
      </header>

      {query.isLoading && !query.data ? (
        <PosterGridSkeleton columns="grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7" />
      ) : query.isError ? (
        <State
          title="Could not load this list"
          body="Check that the server is running and reachable, then refresh."
        />
      ) : items.length === 0 ? (
        <State icon={Icon} title={meta.emptyTitle} body={meta.empty} />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7">
          {items.map((item) => (
            <div key={item.id} className="relative flex min-w-0 flex-col">
              <Poster
                item={item}
                sizes="(min-width: 1280px) 220px, (min-width: 768px) 200px, 180px"
                className="aspect-[2/3] h-auto w-full"
              />
              {kind === "hidden" && (
                <button
                  type="button"
                  onClick={() => {
                    void api.setFlags(item.id, { hidden: false }).then(() => {
                      void queryClient.invalidateQueries({ queryKey: ["home"] });
                      void queryClient.invalidateQueries({ queryKey: ["items"] });
                    });
                  }}
                  aria-label={`Unhide ${item.name}`}
                  title="Unhide"
                  className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/65 text-white backdrop-blur transition-colors hover:bg-black/85"
                >
                  <RotateCcw size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

export const Route = createFileRoute("/list/$kind")({
  component: ListRoute,
});
