import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SQLite from "expo-sqlite";
import type { LocalState } from "@flux/local-library/library";
import { serializeRecords } from "@/core/library/serialize-records";
const database = SQLite.openDatabaseAsync("flux-library.db").then(
  async (db) => {
    await db.execAsync(`PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS library_state (id INTEGER PRIMARY KEY CHECK(id = 1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS media (id INTEGER PRIMARY KEY, value TEXT NOT NULL);`);
    return db;
  },
);

/**
 * 53-bit string hash (cyrb53). The save cache keeps one number per record
 * instead of a second full JSON copy of the library, which on a large library
 * was several megabytes of JS heap held for the life of the app.
 */
export function contentHash(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0) + text.length / 2 ** 32;
}

// Hashes of the last-saved content, used to skip rewriting unchanged rows.
let savedHeaderJson: string | null = null;
let savedRecords = new Map<number, number>();
const RESTORE_PAGE_SIZE = 128;

// Serialize saves so an older transaction cannot overwrite newer state.
let pendingSave: Promise<void> = Promise.resolve();
function enqueue(task: () => Promise<void>) {
  const operation = pendingSave.then(task);
  pendingSave = operation.catch(() => {});
  return operation;
}

export function saveLibrary(state: LocalState): Promise<void> {
  return enqueue(async () => {
    const { records, ...header } = state;
    await persistLibrary(JSON.stringify(header), await serializeRecords(records));
  });
}

/** Fast path used by LocalLibrary: records arrive already serialized. */
export function saveSerializedLibrary(header: string, records: Map<number, string>): Promise<void> {
  return enqueue(() => persistLibrary(header, records));
}

async function persistLibrary(headerJson: string, nextRecords: Map<number, string>) {
  const db = await database;
  const hashes = new Map<number, number>();
  const updates: [number, string][] = [];
  for (const [id, json] of nextRecords) {
    const hash = contentHash(json);
    hashes.set(id, hash);
    if (savedRecords.get(id) !== hash) updates.push([id, json]);
  }
  const deletions = [...savedRecords.keys()].filter(id => !nextRecords.has(id));
  if (headerJson !== savedHeaderJson || updates.length || deletions.length) {
    await db.withExclusiveTransactionAsync(async tx => {
      if (headerJson !== savedHeaderJson)
        await tx.runAsync("INSERT OR REPLACE INTO library_state (id, value) VALUES (1, ?)", headerJson);
      for (const id of deletions) await tx.runAsync("DELETE FROM media WHERE id = ?", id);
      if (updates.length) {
        const statement = await tx.prepareAsync("INSERT OR REPLACE INTO media (id, value) VALUES (?, ?)");
        try {
          for (const [id, json] of updates) await statement.executeAsync(id, json);
        } finally {
          await statement.finalizeAsync();
        }
      }
    });
    savedHeaderJson = headerJson;
  }
  savedRecords = hashes;
}
export async function loadLibrary(): Promise<LocalState | null> {
  const db = await database;
  const header = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM library_state WHERE id = 1",
  );
  if (header) {
    const records: LocalState["records"] = [];
    const hashes = new Map<number, number>();
    let after = Number.MIN_SAFE_INTEGER;
    while (true) {
      const rows = await db.getAllAsync<{ id: number; value: string }>(
        "SELECT id, value FROM media WHERE id > ? ORDER BY id LIMIT ?",
        after, RESTORE_PAGE_SIZE,
      );
      for (const row of rows) {
        records.push(JSON.parse(row.value) as LocalState["records"][number]);
        hashes.set(row.id, contentHash(row.value));
        after = row.id;
      }
      if (rows.length < RESTORE_PAGE_SIZE) break;
    }
    // Prime the incremental-save cache so the first save after launch only
    // writes what actually changed. The stored strings are the exact JSON
    // written by the saves above, so hashing them matches the next save.
    savedHeaderJson = header.value;
    savedRecords = hashes;
    return { ...JSON.parse(header.value), records };
  }
  const legacy = await AsyncStorage.getItem("flux.local-library.v1");
  if (!legacy) return null;
  const state = JSON.parse(legacy) as LocalState;
  if (
    state.version !== 1 ||
    !Array.isArray(state.records) ||
    !Array.isArray(state.roots)
  )
    throw new Error("The saved local library could not be migrated.");
  await saveLibrary(state);
  return state;
}
