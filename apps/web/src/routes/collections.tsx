/// Collections: create a list, add titles, and browse the result.
import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers as FolderHeart, Plus, Bin2 as Trash2, X } from "@keyline-icons/react";
import { Button, Input } from "@heroui/react";
import { api, type ItemCard } from "@/client";
import { queries } from "@/queries";
import { Page } from "@/components/page";
import { PosterGridSkeleton } from "@/components/skeletons";
import { Poster } from "@/components/poster";
import { State } from "@/components/state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LoadingImage } from "@/components/loading-image";

function CollectionListSkeleton() {
  // Sidebar rows (poster thumb + name + count) beside a collection's grid,
  // on the same two-column frame as the loaded page.
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[20rem_minmax(0,1fr)]" aria-hidden>
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="px-3 pb-1 pt-3">
          <div className="flex h-[15px] items-center">
            <div className="skeleton h-2 w-28 rounded" />
          </div>
        </div>
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex items-center gap-3 px-3 py-2.5">
            <div className="skeleton h-12 w-9 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1">
              <div className="flex h-4 items-center">
                <div className="skeleton h-3 w-3/5 rounded" />
              </div>
              <div className="mt-0.5 flex h-[15px] items-center">
                <div className="skeleton h-2 w-12 rounded" />
              </div>
            </div>
          </div>
        ))}
        <div className="p-3">
          <div className="skeleton h-9 w-full rounded-full" />
        </div>
      </div>
      <CollectionDetailSkeleton />
    </div>
  );
}

function CollectionDetailSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-4">
        <div className="flex h-7 items-center">
          <div className="skeleton h-5 w-48 rounded-md" />
        </div>
        <div className="mt-1 flex h-4 items-center">
          <div className="skeleton h-2.5 w-36 rounded" />
        </div>
      </div>
      <PosterGridSkeleton
        columns="grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7"
        count={8}
      />
    </div>
  );
}

function CollectionsRoute() {
  const { id } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useQuery(queries.collections());
  const selected = useQuery({
    ...queries.collection(id ?? 0),
    enabled: id != null,
  });
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["collections"] });
    if (id != null) await queryClient.invalidateQueries({ queryKey: ["collection", id] });
  };

  const fail = (caught: unknown, message: string) =>
    setError(caught instanceof Error ? caught.message : message);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.createCollection(name.trim());
      setName("");
      setCreating(false);
      await refresh();
      void navigate({ to: "/collections", search: { id: result.collection.id } });
    } catch (caught) {
      fail(caught, "Could not create the collection.");
    } finally {
      setBusy(false);
    }
  };

  const removeItem = async (itemId: number) => {
    if (id == null) return;
    setError("");
    try {
      await api.removeFromCollection(id, itemId);
      await refresh();
    } catch (caught) {
      fail(caught, "Could not remove the title.");
    }
  };

  const removeCollection = async () => {
    if (id == null) return;
    setError("");
    try {
      await api.deleteCollection(id);
      await refresh();
      void navigate({ to: "/collections", search: {} });
    } catch (caught) {
      fail(caught, "Could not delete the collection.");
    }
  };

  const collections = list.data?.collections ?? [];
  const automatic = collections.filter((collection) => collection.source === "tmdb");
  const custom = collections.filter((collection) => collection.source !== "tmdb");
  const current = selected.data;
  const items: ItemCard[] = current?.items ?? [];
  const automaticCollection = current?.collection.source === "tmdb";

  const newCollectionButton = (className = "") => (
    <Button
      type="button"
      onPress={() => setCreating((value) => !value)}
      className={`inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[11px] font-semibold text-accent-foreground transition-colors hover:bg-accent/88 [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-3.5 ${className}`}
    >
      <Plus size={14} />
      New collection
    </Button>
  );

  return (
    <Page className="pt-4 sm:pt-6">
      {creating && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
          className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3"
        >
          <Input
            autoFocus
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Collection name"
            aria-label="Collection name"
            fullWidth
            className="min-w-52 flex-1"
          />
          <Button
            type="submit"
            isDisabled={!name.trim() || busy}
            className="h-9 rounded-full bg-accent px-3 text-[11px] font-semibold text-accent-foreground hover:bg-accent/88"
          >
            {busy ? "Creating…" : "Create collection"}
          </Button>
          <Button
            type="button"
            onPress={() => {
              setCreating(false);
              setName("");
            }}
            isIconOnly
            className="h-9 w-9 rounded-lg text-muted hover:bg-surface-secondary [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-3.5"
            aria-label="Cancel"
          >
            <X size={14} />
          </Button>
        </form>
      )}

      {error && (
        <p role="alert" className="mb-4 text-sm text-danger-soft-foreground">
          {error}
        </p>
      )}

      {list.isLoading && !list.data ? (
        <CollectionListSkeleton />
      ) : collections.length === 0 ? (
        creating ? null : (
          <State
            icon={FolderHeart}
            title="No collections yet"
            body="Movie series from TMDB are grouped here automatically. Create a collection to group other titles."
            action={newCollectionButton()}
          />
        )
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-xl border border-border bg-surface xl:sticky xl:top-[5.5rem] xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto">
            {automatic.length > 0 && (
              <div>
                <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                  TMDB collections
                </p>
                <ul>
                  {automatic.map((collection) => (
                    <li key={collection.id}>
                      <Link
                        to="/collections"
                        search={{ id: collection.id }}
                        className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-secondary/45"
                      >
                        <span className="relative h-12 w-9 shrink-0 overflow-hidden rounded-md bg-surface-secondary">
                          <LoadingImage
                            src={collection.poster}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                            fallback={
                              <span className="flex h-full w-full items-center justify-center text-muted">
                                <FolderHeart size={14} />
                              </span>
                            }
                          />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            title={collection.name}
                            className="block truncate text-[12px] font-semibold text-foreground"
                          >
                            {collection.name}
                          </span>
                          <span className="mt-0.5 block text-[10.5px] text-muted">
                            {collection.count.toLocaleString()}{" "}
                            {collection.count === 1 ? "title" : "titles"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {custom.length > 0 && (
              <div>
                <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                  Your collections
                </p>
                <ul>
                  {custom.map((collection) => (
                    <li key={collection.id}>
                      <Link
                        to="/collections"
                        search={{ id: collection.id }}
                        className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-surface-secondary/45"
                      >
                        <span className="relative h-12 w-9 shrink-0 overflow-hidden rounded-md bg-surface-secondary">
                          <LoadingImage
                            src={collection.poster}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                            fallback={
                              <span className="flex h-full w-full items-center justify-center text-muted">
                                <FolderHeart size={14} />
                              </span>
                            }
                          />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            title={collection.name}
                            className="block truncate text-[12px] font-semibold text-foreground"
                          >
                            {collection.name}
                          </span>
                          <span className="mt-0.5 block text-[10.5px] text-muted">
                            {collection.count.toLocaleString()}{" "}
                            {collection.count === 1 ? "title" : "titles"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="p-3">{newCollectionButton("w-full justify-center")}</div>
          </aside>

          <section className="min-w-0">
            {id == null ? (
              <State
                icon={FolderHeart}
                title="Select a collection"
                body="Select a collection, or create a new one."
              />
            ) : selected.isLoading && !current ? (
              <CollectionDetailSkeleton />
            ) : !current ? (
              <State title="Collection not found" body="It may have been removed." />
            ) : (
              <>
                <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-sans text-xl font-bold tracking-[-0.03em] text-foreground [overflow-wrap:anywhere]">
                      {current.collection.name}
                    </h2>
                    <p className="mt-1 text-[11.5px] text-muted">
                      {items.length.toLocaleString()} {items.length === 1 ? "title" : "titles"}
                      {automaticCollection ? " · Automatic TMDB collection" : ""}
                    </p>
                  </div>
                  {!automaticCollection && (
                    <Button
                      type="button"
                      onPress={() => setConfirmDelete(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-transparent px-2.5 text-[10.5px] font-semibold text-muted transition-colors hover:border-danger/30 hover:bg-danger/10 hover:text-danger-soft-foreground [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-3"
                    >
                      <Trash2 size={12} />
                      Delete collection
                    </Button>
                  )}
                </header>

                {items.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border p-8 text-center text-[12px] text-muted">
                    No titles in this collection. Open a title’s More options menu and choose “Add to collection”.
                  </div>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7">
                    {items.map((item) => (
                      <div key={item.id} className="group relative flex min-w-0 flex-col">
                        <Poster
                          item={item}
                          sizes="(min-width: 1280px) 220px, (min-width: 768px) 200px, 180px"
                          className="aspect-[2/3] h-auto w-full"
                        />
                        <Button
                          type="button"
                          onPress={() => void removeItem(item.id)}
                          isIconOnly
                          aria-label={`Remove ${item.name} from collection`}
                          className="absolute right-2 top-2 h-7 w-7 rounded-full border border-white/20 bg-black/65 text-white opacity-0 backdrop-blur transition-opacity hover:bg-black/85 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-3"
                        >
                          <X size={12} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${current?.collection.name ?? ""}”?`}
        body="Titles stay in your library."
        confirmLabel="Delete collection"
        onConfirm={() => void removeCollection()}
      />
    </Page>
  );
}

export const Route = createFileRoute("/collections")({
  validateSearch: (search: Record<string, unknown>): { id?: number } => {
    const value = Number(search.id);
    // Negative ids address read-only TMDB collections.
    return Number.isInteger(value) && value !== 0 ? { id: value } : {};
  },
  component: CollectionsRoute,
});
