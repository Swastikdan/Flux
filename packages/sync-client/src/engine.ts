import { SyncClient, SyncHttpError } from "./client";
import { LIMITS, invalidRecord, newer, recordId, type SyncRecord, type SyncResponse } from "./protocol";

/**
 * Offline-first sync engine.
 *
 * Local writes land in a coalesced outbox (one entry per `(kind, key)`, so a
 * playback session that reports progress every few seconds costs one record,
 * not hundreds) and are pushed in a single request that also pulls remote
 * changes. Nothing here blocks the UI: failures back off and retry, and the
 * app keeps working on its own data the whole time.
 */

export interface SyncEngineState {
  version: 1;
  cursor: string | null;
  outbox: SyncRecord[];
  /** serverTime - localTime, from the last successful round trip. */
  clockOffset: number;
  lastSyncAt: number | null;
}

export interface SyncStateStore {
  load(): Promise<SyncEngineState | null>;
  save(state: SyncEngineState): Promise<void>;
}

export type SyncPhase = "idle" | "syncing" | "offline" | "error" | "unauthorized" | "stopped";

export interface SyncStatus {
  phase: SyncPhase;
  pending: number;
  lastSyncAt: number | null;
  error: string | null;
  /** When the next automatic attempt is scheduled (ms epoch), if any. */
  nextAttemptAt: number | null;
}

export interface SyncEngineOptions {
  client: SyncClient;
  store: SyncStateStore;
  /**
   * Apply remote records to local data. Called with batches; must be
   * idempotent. Records for kinds the app does not know should be ignored.
   */
  apply(records: SyncRecord[]): Promise<void> | void;
  /** Debounce between a local write and its push. */
  pushDelayMs?: number;
  /** Periodic pull while running. 0 disables. */
  intervalMs?: number;
  now?: () => number;
  /** Max round trips per sync call when the backend reports `more`. */
  maxPages?: number;
}

const emptyState = (): SyncEngineState => ({ version: 1, cursor: null, outbox: [], clockOffset: 0, lastSyncAt: null });

/** Clamp the stored clock offset so one bad response cannot move time by days. */
const MAX_OFFSET = 24 * 3600_000;

export class SyncEngine {
  private state: SyncEngineState = emptyState();
  private outbox = new Map<string, SyncRecord>();
  private loaded: Promise<void> | null = null;
  private running = false;
  private inFlight: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<(status: SyncStatus) => void>();
  private current: SyncStatus = { phase: "stopped", pending: 0, lastSyncAt: null, error: null, nextAttemptAt: null };
  private readonly now: () => number;

  constructor(private readonly options: SyncEngineOptions) {
    this.now = options.now ?? Date.now;
  }

  get status() {
    return this.current;
  }

  subscribe(listener: (status: SyncStatus) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(patch: Partial<SyncStatus>) {
    this.current = { ...this.current, ...patch, pending: this.outbox.size, lastSyncAt: this.state.lastSyncAt };
    for (const listener of this.listeners) listener(this.current);
  }

  private load() {
    this.loaded ??= this.options.store.load().then((saved) => {
      if (saved?.version === 1) this.state = { ...emptyState(), ...saved };
      // Writes made before load finished are newer than anything on disk.
      const early = [...this.outbox.values()];
      this.outbox = new Map(this.state.outbox.map((record) => [recordId(record.kind, record.key), record]));
      for (const record of early) this.outbox.set(recordId(record.kind, record.key), record);
    }).catch(() => {
      this.state = emptyState();
    });
    return this.loaded;
  }

  private persist() {
    const snapshot: SyncEngineState = { ...this.state, outbox: [...this.outbox.values()] };
    this.saveQueue = this.saveQueue.then(() => this.options.store.save(snapshot)).catch(() => {});
    return this.saveQueue;
  }

  /** Wall clock corrected to the backend's view of time. */
  clock() {
    return Math.round(this.now() + this.state.clockOffset);
  }

  /**
   * Record a local change. `value === null` writes a tombstone. Safe to call
   * before `start()` and while signed out: changes wait in the outbox.
   */
  record(kind: string, key: string, value: unknown, at?: number) {
    // `at` is when the change really happened (local clock), e.g. when seeding
    // existing history, so an old local edit never beats a newer remote one.
    const updatedAt = at === undefined ? this.clock() : Math.max(1, Math.round(at + this.state.clockOffset));
    const record: SyncRecord = value === null
      ? { kind, key, value: null, deleted: true, updatedAt }
      : { kind, key, value, updatedAt };
    // A record the backend would refuse must never wedge the outbox.
    if (invalidRecord(record)) return;
    const id = recordId(kind, key);
    const previous = this.outbox.get(id);
    if (previous && previous.updatedAt >= record.updatedAt) {
      if (at !== undefined) return; // a seeded value never replaces a pending edit
      record.updatedAt = previous.updatedAt + 1;
    }
    this.outbox.set(id, record);
    void this.load().then(() => this.persist());
    this.publish({});
    if (this.running) this.schedule(this.options.pushDelayMs ?? 2_000);
  }

  /** Begin syncing. Resolves when the first round trip settles (it never rejects). */
  start(): Promise<void> {
    if (this.running) return this.inFlight ?? Promise.resolve();
    this.running = true;
    this.failures = 0;
    this.publish({ phase: "idle", error: null });
    return this.syncNow();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.publish({ phase: "stopped", nextAttemptAt: null });
  }

  /** Forget the cursor and outbox, e.g. after signing out. */
  async reset() {
    this.stop();
    await this.load();
    this.state = emptyState();
    this.outbox.clear();
    await this.persist();
    this.publish({ phase: "stopped", error: null });
  }

  private schedule(delay: number) {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    const at = this.now() + delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, delay);
    this.publish({ nextAttemptAt: at });
  }

  /** Push pending changes and pull remote ones. Concurrent calls share one run. */
  syncNow(): Promise<void> {
    if (!this.running) return Promise.resolve();
    if (this.inFlight) {
      // A write may have landed mid-request: run once more after this one.
      this.queued ??= this.inFlight.then(() => {
        this.queued = null;
        return this.syncNow();
      });
      return this.queued;
    }
    this.inFlight = this.run().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async run() {
    await this.load();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.publish({ phase: "syncing", nextAttemptAt: null });
    try {
      const pages = this.options.maxPages ?? 20;
      for (let page = 0; page < pages && this.running; page++) {
        const response = await this.roundTrip();
        if (!response.more && this.outbox.size === 0) break;
        if (!response.more && response.accepted === 0) break;
      }
      this.failures = 0;
      this.publish({ phase: "idle", error: null });
      const interval = this.options.intervalMs ?? 5 * 60_000;
      if (this.outbox.size) this.schedule(this.options.pushDelayMs ?? 2_000);
      else if (interval > 0) this.schedule(interval);
    } catch (error) {
      this.handleFailure(error);
    }
  }

  private async roundTrip(): Promise<SyncResponse> {
    const batch = [...this.outbox.values()]
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, LIMITS.maxChanges);
    const sentAt = this.now();
    const response = await this.options.client.sync({ cursor: this.state.cursor, changes: batch });
    const receivedAt = this.now();
    if (typeof response?.cursor !== "string" || !Array.isArray(response.changes)) {
      throw new Error("The sync server sent an invalid response.");
    }
    if (Number.isFinite(response.serverTime)) {
      const offset = response.serverTime - (sentAt + receivedAt) / 2;
      this.state.clockOffset = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, Math.round(offset)));
    }
    // Drop what was sent unless it changed again while the request was out.
    for (const sent of batch) {
      const id = recordId(sent.kind, sent.key);
      if (this.outbox.get(id) === sent) this.outbox.delete(id);
    }
    const incoming = response.changes.filter((remote) => {
      const pending = this.outbox.get(recordId(remote.kind, remote.key));
      return !pending || !newer(pending, remote);
    });
    if (incoming.length) await this.options.apply(incoming);
    this.state.cursor = response.cursor;
    this.state.lastSyncAt = receivedAt;
    await this.persist();
    this.publish({});
    return response;
  }

  private handleFailure(error: unknown) {
    const http = error instanceof SyncHttpError ? error : null;
    if (http?.unauthorized) {
      this.running = false;
      this.publish({ phase: "unauthorized", error: http.message, nextAttemptAt: null });
      return;
    }
    this.failures += 1;
    const base = http?.retryAfter ? http.retryAfter * 1000 : Math.min(15 * 60_000, 5_000 * 2 ** (this.failures - 1));
    const delay = Math.round(base * (0.8 + Math.random() * 0.4));
    const message = error instanceof Error ? error.message : String(error);
    this.publish({ phase: http?.status === 0 ? "offline" : "error", error: message });
    // Client errors other than rate limiting will not fix themselves quickly.
    this.schedule(http && !http.transient ? Math.max(delay, 30 * 60_000) : delay);
  }
}
