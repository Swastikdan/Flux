/**
 * Local-episode multi-select on a title page (mark finished / delete) and the
 * long-press action sheet for a single downloaded episode.
 */
import { useState } from "react";
import type { ProgressSink } from "@/core/client/progress-queue";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import type { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import { applyEpisodeAction } from "@/features/catalog/lib/title-actions";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useAppDialog } from "@/shared/ui/app-dialog";

export function useEpisodeSelection({
  api,
  progress,
  titleActions,
  episodeCount,
  localSeasonEpisodes,
  setEpisodesWatchedOverride,
  retry,
  back,
  setActionError,
}: {
  api: LocalCatalog;
  progress: ProgressSink;
  /** The screen's shared action sheet, so its busy guard covers every caller. */
  titleActions: ReturnType<typeof useTitleActions>;
  /** Local episodes of the whole title; deleting the last one leaves the page. */
  episodeCount: number;
  localSeasonEpisodes: ItemCard[];
  setEpisodesWatchedOverride: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  retry: () => void;
  back: () => void;
  setActionError: (message: string) => void;
}) {
  const showDialog = useAppDialog();
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(),
  );

  function start(ep?: ItemCard) {
    triggerHaptic("selection");
    setSelecting(true);
    setSelectedIds(ep ? new Set([ep.id]) : new Set());
  }
  function end() {
    setSelecting(false);
    setSelectedIds(new Set());
  }
  function toggle(ep: ItemCard) {
    triggerHaptic("selection");
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(ep.id)) next.delete(ep.id);
      else next.add(ep.id);
      return next;
    });
  }
  const selectedCount = selectedIds.size;
  const allSeasonSelected =
    localSeasonEpisodes.length > 0 &&
    localSeasonEpisodes.every((episode) => selectedIds.has(episode.id));
  function toggleSeason() {
    triggerHaptic("selection");
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allSeasonSelected) {
        for (const episode of localSeasonEpisodes) next.delete(episode.id);
      } else {
        for (const episode of localSeasonEpisodes) next.add(episode.id);
      }
      return next;
    });
  }
  async function finishSelected() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    setEpisodesWatchedOverride((previous) => {
      const next = { ...previous };
      for (const id of ids) next[id] = true;
      return next;
    });
    try {
      await applyEpisodeAction(api, progress, ids, "finished");
      retry();
      end();
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Could not update episode progress.",
      );
    }
  }
  async function deleteEpisodes(ids: number[]) {
    if (!ids.length) return;
    const remaining = episodeCount - ids.length;
    try {
      await applyEpisodeAction(api, progress, ids, "delete");
      end();
      if (remaining <= 0) back();
      else retry();
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Could not delete episode files.",
      );
      retry();
    }
  }
  function deleteSelected() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    showDialog(
      ids.length === 1 ? "Delete episode?" : `Delete ${ids.length} episodes?`,
      ids.length === 1
        ? "This permanently deletes this episode's video file from your device."
        : "This permanently deletes the selected video files from your device.",
      [
        {
          text: ids.length === 1 ? "Delete" : "Delete episodes",
          style: "destructive",
          onPress: () => void deleteEpisodes(ids),
        },
      ],
    );
  }
  /** Long-press sheet for one downloaded episode. */
  function openEpisodeActions(ep: ItemCard, watchedState: boolean) {
    const clearOverride = () =>
      setEpisodesWatchedOverride((previous) => {
        if (!(ep.id in previous)) return previous;
        const next = { ...previous };
        delete next[ep.id];
        return next;
      });
    titleActions(
      {
        ...ep,
        watch: {
          position: 0,
          duration: null,
          percent: 0,
          ...ep.watch,
          played: watchedState,
        },
      },
      {
        onSelect: () => start(ep),
        onChanged: () => {
          clearOverride();
          retry();
        },
        onDeleted: () => {
          clearOverride();
          if (episodeCount <= 1) back();
          else retry();
        },
      },
    );
  }

  return {
    selecting,
    selectedIds,
    selectedCount,
    allSeasonSelected,
    toggle,
    end,
    toggleSeason,
    finishSelected,
    deleteSelected,
    openEpisodeActions,
  };
}
