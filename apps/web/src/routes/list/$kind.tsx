/// Server-backed watchlist, favorites, and hidden-title lists.
import { createFileRoute, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, EyeOff, Heart, RotateCcw } from "lucide-react";
import { api } from "@/client";
import { queries } from "@/queries";
import { Poster } from "@/components/poster";
import { Page } from "@/components/page";
import { State } from "@/components/state";

type ListKind = "watchlist" | "favorites" | "hidden";

const META: Record<ListKind, { title: string; empty: string; icon: typeof Bookmark }> = {
  watchlist: {
    title: "Watchlist",
    empty: "Add titles from their page to watch later.",
    icon: Bookmark,
  },
  favorites: {
    title: "Favorites",
    empty: "Titles you favorite appear here.",
    icon: Heart,
  },
  hidden: {
    title: "Hidden titles",
    empty: "Hidden titles stay out of Home and the grids. Open one to unhide it.",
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
        <p className="mt-1.5 text-[12px] text-muted">
          {items.length.toLocaleString()} {items.length === 1 ? "title" : "titles"}
        </p>
      </header>

      {query.isLoading && !query.data ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-4">
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index} className="skeleton aspect-[2/3] rounded-xl" />
          ))}
        </div>
      ) : query.isError ? (
        <State title="Couldn't load this list" body="Is Flux running on this machine?" />
      ) : items.length === 0 ? (
        <State icon={Icon} title={`No ${meta.title.toLowerCase()} yet`} body={meta.empty} />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7">
          {items.map((item) => (
            <div key={item.id} className="relative">
              <Poster item={item} sizes="(min-width: 1280px) 220px, (min-width: 768px) 200px, 180px" />
              {kind === "hidden" && (
                <button
                  type="button"
                  onClick={() => {
                    void api.setFlags(item.id, { hidden: false }).then(() => {
                      void queryClient.invalidateQueries({ queryKey: ["home"] });
                      void queryClient.invalidateQueries({ queryKey: ["items"] });
                    });
                  }}
                  aria-label={`Restore ${item.name}`}
                  title="Restore"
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
