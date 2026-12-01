import type { Watch } from "@flux/api-client/types";
import { titleKey } from "@flux/sync-client/keys";
import { newer, type ProgressValue, type SyncRecord } from "@flux/sync-client/protocol";
import type { LocalLibrary, LocalRecord, UserStateChange } from "./library";

/**
 * Bridges a device library to the optional sync engine: user edits go out as
 * `progress` / `watchlist` records, and remote records are applied back by
 * stable title key. The library itself never knows sync exists.
 *
 * Cross-device matching: a title matched on TMDB is keyed `tmdb:…`, but the
 * same file on a device without a match is keyed by name (`name:movie:…`).
 * So every change is written under both keys, and a remote record lands on a
 * local title when either key matches. Values stay exactly as the protocol
 * defines them, so older apps keep working.
 *
 * Conflicts: newest edit wins, by when it was really made. Seeded history
 * carries its real edit time (or "unknown", which loses to any known edit),
 * several records for one title in a batch resolve to the newest, and a
 * remote record older than this device's own last edit is ignored.
 */

export interface SyncSink {
  record(kind: string, key: string, value: unknown, at?: number): void;
}

/** Keeps remote records for titles that are not on this device yet, across restarts. */
export interface DeferredStore {
  load(): Promise<SyncRecord[] | null>;
  save(records: SyncRecord[]): Promise<void>;
}

/** Key for the playable file behind a record (movie or episode). */
export function progressKey(record: LocalRecord) {
  return progressKeys(record)[0] ?? null;
}

/** Key for the browsable title (movie, or the series an episode belongs to). */
export function watchlistKey(record: LocalRecord) {
  return watchlistKeys(record)[0] ?? null;
}

function unique(keys: Array<string | null>) {
  return [...new Set(keys.filter((key): key is string => Boolean(key)))];
}

/** Primary key first, then the name-based key when the primary is a TMDB one. */
export function progressKeys(record: LocalRecord): string[] {
  const card = record.card;
  if (card.kind === "episode") {
    const base = { kind: "episode", seriesName: card.parentTitle, season: card.seasonNumber, episode: card.episodeNumber };
    return unique([titleKey({ ...base, seriesTmdbId: record.tmdbId ?? null }), titleKey(base)]);
  }
  const base = { kind: "movie", name: card.name, year: card.year };
  return unique([titleKey({ ...base, tmdbId: record.tmdbId ?? card.tmdbId }), titleKey(base)]);
}

export function watchlistKeys(record: LocalRecord): string[] {
  const card = record.card;
  if (card.kind === "episode") {
    const base = { kind: "series", name: card.parentTitle };
    return unique([titleKey({ ...base, tmdbId: record.tmdbId ?? null }), titleKey(base)]);
  }
  return progressKeys(record);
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

/** Newest of the records stored under any of `keys`. */
function newest(map: Map<string, SyncRecord>, keys: string[]) {
  let best: SyncRecord | undefined;
  for (const key of keys) {
    const candidate = map.get(key);
    if (candidate && (!best || newer(candidate, best))) best = candidate;
  }
  return best;
}

/** Remote records whose title is not on this device yet, kept to apply after a scan. */
const MAX_DEFERRED = 5000;
/** Edit time for history from before sync recorded edit times: loses to any known edit. */
const UNKNOWN_TIME = 1;

export function connectLibrarySync(library: LocalLibrary, sink: SyncSink, options: { deferred?: DeferredStore } = {}) {
  const deferred = new Map<string, SyncRecord>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function saveDeferred() {
    if (!options.deferred || saveTimer || disposed) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void options.deferred!.save([...deferred.values()]).catch(() => {});
    }, 1000);
  }

  const unsubscribeUser = library.onUserChange((change: UserStateChange) => {
    const kind = change.type === "watch" ? "progress" : "watchlist";
    const seen = new Set<string>();
    for (const record of change.records) {
      const keys = kind === "progress" ? progressKeys(record) : watchlistKeys(record);
      const value = kind === "progress" ? progressValue(record.card.watch) : record.watchlist ? true : null;
      for (const key of keys) {
        if (seen.has(key)) continue;
        seen.add(key);
        sink.record(kind, key, value);
      }
    }
  });

  async function applyRecords(records: Iterable<SyncRecord>) {
    const progress = new Map<string, SyncRecord>();
    const watchlist = new Map<string, SyncRecord>();
    for (const record of records) {
      const target = record.kind === "progress" ? progress : record.kind === "watchlist" ? watchlist : null;
      if (!target) continue;
      const previous = target.get(record.key);
      if (!previous || newer(record, previous)) target.set(record.key, record);
    }
    if (!progress.size && !watchlist.size) return;
    const matched = new Set<string>();
    await library.applySynced((local) => {
      let changed = false;
      if (progress.size) {
        const keys = progressKeys(local);
        for (const key of keys) if (progress.has(key)) matched.add(`progress\u0000${key}`);
        const remote = newest(progress, keys);
        // This device's own later edit wins over an older remote one.
        if (remote && remote.updatedAt > (local.watchAt ?? 0)) {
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
          if (local.watchAt !== remote.updatedAt) {
            local.watchAt = remote.updatedAt;
            changed = true;
          }
        }
      }
      if (watchlist.size) {
        const keys = watchlistKeys(local);
        for (const key of keys) if (watchlist.has(key)) matched.add(`watchlist\u0000${key}`);
        const flag = newest(watchlist, keys);
        if (flag && flag.updatedAt > (local.watchlistAt ?? 0)) {
          const on = !flag.deleted && flag.value === true;
          if (Boolean(local.watchlist) !== on) {
            local.watchlist = on;
            changed = true;
          }
          if (local.watchlistAt !== flag.updatedAt) {
            local.watchlistAt = flag.updatedAt;
            changed = true;
          }
        }
      }
      return changed;
    });
    let dirty = false;
    for (const record of [...progress.values(), ...watchlist.values()]) {
      const id = `${record.kind}\u0000${record.key}`;
      const held = deferred.get(id);
      if (matched.has(id)) {
        dirty ||= deferred.delete(id);
      } else if (!held || newer(record, held)) {
        deferred.delete(id);
        deferred.set(id, record);
        dirty = true;
      }
    }
    // Oldest-first eviction keeps memory bounded on huge histories.
    while (deferred.size > MAX_DEFERRED) {
      deferred.delete(deferred.keys().next().value!);
      dirty = true;
    }
    if (dirty) saveDeferred();
  }

  const restored = options.deferred?.load().then((saved) => {
    if (disposed || !Array.isArray(saved)) return;
    for (const record of saved) {
      const id = `${record.kind}\u0000${record.key}`;
      if (!deferred.has(id)) deferred.set(id, record);
    }
    if (deferred.size) return applyRecords([...deferred.values()]);
  }).catch(() => {});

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
    /** Resolves once records parked by a previous run are loaded and retried. */
    ready: () => restored ?? Promise.resolve(),
    /**
     * Queue every current watch / watchlist state, e.g. on first sign-in.
     * Each carries its real edit time so the backend keeps whichever device
     * changed a title last, instead of whichever signed in last.
     */
    seed() {
      const sent = new Set<string>();
      let titles = 0;
      for (const record of library.state.records) {
        if (record.card.watch) {
          const keys = progressKeys(record).filter((key) => !sent.has(`p\u0000${key}`));
          if (keys.length) titles += 1;
          for (const key of keys) {
            sent.add(`p\u0000${key}`);
            sink.record("progress", key, progressValue(record.card.watch), record.watchAt ?? UNKNOWN_TIME);
          }
        }
        if (record.watchlist) {
          const keys = watchlistKeys(record).filter((key) => !sent.has(`w\u0000${key}`));
          if (keys.length) titles += 1;
          for (const key of keys) {
            sent.add(`w\u0000${key}`);
            sink.record("watchlist", key, true, record.watchlistAt ?? UNKNOWN_TIME);
          }
        }
      }
      return titles;
    },
    get deferred() {
      return deferred.size;
    },
    dispose() {
      disposed = true;
      unsubscribeUser();
      unsubscribeLibrary();
      if (retry) clearTimeout(retry);
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        void options.deferred?.save([...deferred.values()]).catch(() => {});
      }
      deferred.clear();
    },
  };
}
