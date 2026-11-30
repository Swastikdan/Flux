import type { Watch } from "@flux/api-client/types";
import { titleKey } from "@flux/sync-client/keys";
import type { ProgressValue, SyncRecord } from "@flux/sync-client/protocol";
import type { LocalLibrary, LocalRecord, UserStateChange } from "./library";

/**
 * Bridges a device library to the optional sync engine: user edits go out as
 * `progress` / `watchlist` records, and remote records are applied back by
 * stable title key. The library itself never knows sync exists.
 */

export interface SyncSink {
  record(kind: string, key: string, value: unknown): void;
}

/** Key for the playable file behind a record (movie or episode). */
export function progressKey(record: LocalRecord) {
  const card = record.card;
  if (card.kind === "episode") {
    return titleKey({ kind: "episode", seriesTmdbId: record.tmdbId ?? null, seriesName: card.parentTitle,
      season: card.seasonNumber, episode: card.episodeNumber });
  }
  return titleKey({ kind: "movie", tmdbId: record.tmdbId ?? card.tmdbId, name: card.name, year: card.year });
}

/** Key for the browsable title (movie, or the series an episode belongs to). */
export function watchlistKey(record: LocalRecord) {
  const card = record.card;
  if (card.kind === "episode") {
    return titleKey({ kind: "series", tmdbId: record.tmdbId ?? null, name: card.parentTitle });
  }
  return progressKey(record);
}

function progressValue(watch: Watch | null): ProgressValue | null {
  if (!watch) return null;
  return { position: Math.max(0, Math.round(watch.position * 10) / 10), duration: watch.duration, played: watch.played };
}

function isProgress(value: unknown): value is ProgressValue {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<ProgressValue>;
  return typeof v.position === "number" && Number.isFinite(v.position) && v.position >= 0
    && (v.duration === null || (typeof v.duration === "number" && Number.isFinite(v.duration) && v.duration > 0))
    && typeof v.played === "boolean";
}

function sameWatch(a: Watch | null | undefined, b: Watch | null) {
  if (!a || !b) return !a && !b;
  return Math.abs(a.position - b.position) < 1 && a.played === b.played && a.duration === b.duration;
}

/** Remote records whose title is not on this device yet, kept to apply after a scan. */
const MAX_DEFERRED = 5000;

export function connectLibrarySync(library: LocalLibrary, sink: SyncSink) {
  const deferred = new Map<string, SyncRecord>();

  const unsubscribeUser = library.onUserChange((change: UserStateChange) => {
    if (change.type === "watch") {
      const seen = new Set<string>();
      for (const record of change.records) {
        const key = progressKey(record);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        sink.record("progress", key, progressValue(record.card.watch));
      }
    } else {
      const seen = new Set<string>();
      for (const record of change.records) {
        const key = watchlistKey(record);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        sink.record("watchlist", key, record.watchlist ? true : null);
      }
    }
  });

  async function applyRecords(records: Iterable<SyncRecord>) {
    const progress = new Map<string, SyncRecord>();
    const watchlist = new Map<string, SyncRecord>();
    for (const record of records) {
      if (record.kind === "progress") progress.set(record.key, record);
      else if (record.kind === "watchlist") watchlist.set(record.key, record);
    }
    if (!progress.size && !watchlist.size) return;
    const matched = new Set<string>();
    await library.applySynced((local) => {
      let changed = false;
      const pKey = progress.size ? progressKey(local) : null;
      const remote = pKey ? progress.get(pKey) : undefined;
      if (pKey && remote) {
        matched.add(`progress\u0000${pKey}`);
        const value = !remote.deleted && isProgress(remote.value) ? remote.value : null;
        const duration = value?.duration ?? local.card.watch?.duration ?? null;
        const next: Watch | null = value ? {
          position: value.position, duration, played: value.played,
          percent: duration ? Math.min(100, 100 * value.position / duration) : value.played ? 100 : 0,
        } : null;
        if (!sameWatch(local.card.watch, next)) {
          local.card.watch = next;
          changed = true;
        }
      }
      const wKey = watchlist.size ? watchlistKey(local) : null;
      const flag = wKey ? watchlist.get(wKey) : undefined;
      if (wKey && flag) {
        matched.add(`watchlist\u0000${wKey}`);
        const on = !flag.deleted && flag.value === true;
        if (Boolean(local.watchlist) !== on) {
          local.watchlist = on;
          changed = true;
        }
      }
      return changed;
    });
    for (const record of [...progress.values(), ...watchlist.values()]) {
      const id = `${record.kind}\u0000${record.key}`;
      if (matched.has(id)) deferred.delete(id);
      else {
        deferred.delete(id);
        deferred.set(id, record);
      }
    }
    // Oldest-first eviction keeps memory bounded on huge histories.
    while (deferred.size > MAX_DEFERRED) deferred.delete(deferred.keys().next().value!);
  }

  // A scan or a new metadata match can make deferred records applicable.
  let lastVersion = library.version;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const unsubscribeLibrary = library.subscribe(() => {
    if (!deferred.size || library.version === lastVersion || library.scanning || retry) return;
    retry = setTimeout(() => {
      retry = null;
      lastVersion = library.version;
      void applyRecords([...deferred.values()]).catch(() => {});
    }, 1500);
  });

  return {
    apply: (records: SyncRecord[]) => applyRecords(records),
    /** Queue every current watch / watchlist state, e.g. on first sign-in. */
    seed() {
      const progress = new Set<string>();
      const lists = new Set<string>();
      for (const record of library.state.records) {
        const pKey = record.card.watch ? progressKey(record) : null;
        if (pKey && !progress.has(pKey)) {
          progress.add(pKey);
          sink.record("progress", pKey, progressValue(record.card.watch));
        }
        const wKey = record.watchlist ? watchlistKey(record) : null;
        if (wKey && !lists.has(wKey)) {
          lists.add(wKey);
          sink.record("watchlist", wKey, true);
        }
      }
      return progress.size + lists.size;
    },
    get deferred() {
      return deferred.size;
    },
    dispose() {
      unsubscribeUser();
      unsubscribeLibrary();
      if (retry) clearTimeout(retry);
      deferred.clear();
    },
  };
}
