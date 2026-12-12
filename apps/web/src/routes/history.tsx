/// Watch history: every movie and episode the account has started, newest first.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Clock3, Bin2 as Trash2, X } from "@keyline-icons/react";
import { Button } from "@heroui/react";
import { api, type ItemCard } from "@/client";
import { queries } from "@/queries";
import { Page } from "@/components/page";
import { PosterSkeleton } from "@/components/skeletons";
import { Poster } from "@/components/poster";
import { State } from "@/components/state";
import { ConfirmDialog } from "@/components/confirm-dialog";

function watchedLabel(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

function HistoryRoute() {
  const queryClient = useQueryClient();
  const history = useQuery(queries.history(200));
  const [busy, setBusy] = useState<number | "all" | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const items = history.data?.items ?? [];

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["history"] });
    void queryClient.invalidateQueries({ queryKey: ["home"] });
    void queryClient.invalidateQueries({ queryKey: ["items"] });
  };

  const remove = async (item: ItemCard) => {
    setBusy(item.id);
    try {
      await api.removeHistory(item.id);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const clear = async () => {
    setBusy("all");
    try {
      await api.clearHistory();
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page className="pt-4 sm:pt-6">
      {items.length > 0 && (
        <div className="flex justify-end pb-6">
          <Button
            type="button"
            onPress={() => setConfirmClear(true)}
            isDisabled={busy !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-transparent px-3 text-[11px] font-semibold text-muted transition-colors hover:border-danger/30 hover:bg-danger/10 hover:text-danger-soft-foreground [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-3.5"
          >
            <Trash2 size={13} />
            {busy === "all" ? "Clearing…" : "Clear history"}
          </Button>
        </div>
      )}

      {history.isLoading && !history.data ? (
        // Poster, caption and the "watched …" line, on the loaded grid.
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7"
          aria-hidden
        >
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index}>
              <PosterSkeleton />
              <div className="flex h-6 items-center pt-0.5">
                <div className="skeleton h-2 w-16 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : history.isError ? (
        <State title="Couldn't load your history" body="Is Flux running on this machine?" />
      ) : items.length === 0 ? (
        <State
          icon={Clock3}
          title="Nothing watched yet"
          body="Finish a movie or an episode and it appears here, newest first, so you can rewatch it in a click."
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-7">
          {items.map((item) => (
            <div key={item.id} className="group relative">
              <Poster
                item={item}
                sizes="(min-width: 1280px) 220px, (min-width: 768px) 200px, 180px"
              />
              <div className="flex items-center justify-between gap-2 pr-1 pt-0.5">
                <p className="text-[10px] text-muted">{watchedLabel(item.watchedAt)}</p>
                <Button
                  type="button"
                  onPress={() => void remove(item)}
                  isDisabled={busy !== null}
                  isIconOnly
                  aria-label={`Remove ${item.name} from history`}
                  className="h-6 w-6 rounded-full bg-transparent text-muted opacity-0 transition-[color,background-color,opacity] hover:bg-surface-secondary hover:text-foreground group-hover:opacity-100 disabled:opacity-30 [&_svg]:mx-0 [&_svg]:my-0 [&_svg]:size-[11px]"
                >
                  <X size={11} />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear watch history?"
        body="Clear your entire watch history and every resume point?"
        confirmLabel="Clear history"
        onConfirm={() => void clear()}
      />
    </Page>
  );
}

export const Route = createFileRoute("/history")({
  component: HistoryRoute,
});
