/**
 * Watch List / library membership for a title page. Offline titles toggle the
 * local watch list optimistically; online titles save to the remote library.
 */
import { useState } from "react";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import type { RemoteDetail } from "@/features/remote/lib/tmdb";
import { useRemote } from "@/features/remote/remote-provider";

export function useTitleWatchlist({
  api,
  item,
  remoteDetail,
  isOffline,
  setActionError,
}: {
  api: LocalCatalog;
  item: ItemCard | null;
  remoteDetail: RemoteDetail | null;
  isOffline: boolean;
  setActionError: (message: string) => void;
}) {
  const { save, isSaved } = useRemote();
  const [savedBusy, setSavedBusy] = useState(false);
  const [localWatchlistBusy, setLocalWatchlistBusy] = useState(false);
  const [watchlistOverride, setWatchlistOverride] = useState<boolean | null>(
    null,
  );
  // A different title (or source) starts from its stored state again.
  const watchlistKey = `${item?.id ?? "none"}:${isOffline ? "offline" : "online"}`;
  const [previousWatchlistKey, setPreviousWatchlistKey] =
    useState(watchlistKey);
  if (previousWatchlistKey !== watchlistKey) {
    setPreviousWatchlistKey(watchlistKey);
    setWatchlistOverride(null);
  }
  const remoteSaved = remoteDetail ? isSaved(remoteDetail) : false;
  const watchlisted =
    watchlistOverride ??
    (isOffline ? Boolean(item?.watchlist) : remoteSaved);
  const watchlistBusy = isOffline ? localWatchlistBusy : savedBusy;

  const toggleSaved = () => {
    if (!remoteDetail || isOffline || savedBusy) return;
    setSavedBusy(true);
    setActionError("");
    void save(remoteDetail)
      .catch(() => setActionError("Could not update your library."))
      .finally(() => setSavedBusy(false));
  };
  const toggleWatchlist = async () => {
    if (isOffline) {
      if (!item || localWatchlistBusy) return;
      const next = !watchlisted;
      setWatchlistOverride(next);
      setLocalWatchlistBusy(true);
      setActionError("");
      try {
        await api.setWatchlist(item.id, next);
      } catch (e) {
        setWatchlistOverride(null);
        setActionError(
          e instanceof Error
            ? e.message
            : "Could not update your watch list.",
        );
      } finally {
        setLocalWatchlistBusy(false);
      }
      return;
    }
    if (remoteDetail) toggleSaved();
  };

  return { remoteSaved, watchlisted, watchlistBusy, toggleSaved, toggleWatchlist };
}
