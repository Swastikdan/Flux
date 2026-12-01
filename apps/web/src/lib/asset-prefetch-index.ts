/** Cache metadata in IndexedDB, with an in-memory fallback. */
const DB_NAME = "flux-prefetch";
const DB_VERSION = 1;
const STORE = "assets";
export const META_VERSION = 1;
const RECONCILED_KEY = "flux.prefetch.reconciled-at";

interface AssetMeta {
  url: string;
  bytes: number;
  lastAccess: number;
  version: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let memoryIndex: Map<string, AssetMeta> | null = null;
let lastReconciledAt: number | null = readReconciledAt();

function memory(): Map<string, AssetMeta> {
  if (!memoryIndex) memoryIndex = new Map();
  return memoryIndex;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "url" });
        } catch {
          /* schema unavailable: the memory fallback still tracks the budget */
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

export async function readAllMeta(): Promise<AssetMeta[]> {
  const db = await openDb();
  if (!db) return [...memory().values()];
  return await new Promise<AssetMeta[]>((resolve) => {
    try {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result as AssetMeta[]) ?? []);
      request.onerror = () => resolve([...memory().values()]);
    } catch {
      resolve([...memory().values()]);
    }
  });
}

export async function readMeta(url: string): Promise<AssetMeta | null> {
  const db = await openDb();
  if (!db) return memory().get(url) ?? null;
  return await new Promise<AssetMeta | null>((resolve) => {
    try {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(url);
      request.onsuccess = () => resolve((request.result as AssetMeta) ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeMeta(meta: AssetMeta): Promise<void> {
  const db = await openDb();
  if (!db) {
    memory().set(meta.url, meta);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(meta);
      request.onsuccess = () => resolve();
      request.onerror = () => {
        memory().set(meta.url, meta);
        resolve();
      };
    } catch {
      memory().set(meta.url, meta);
      resolve();
    }
  });
}

export async function removeMeta(url: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    memory().delete(url);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(STORE, "readwrite").objectStore(STORE).delete(url);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearMeta(): Promise<void> {
  memory().clear();
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(STORE, "readwrite").objectStore(STORE).clear();
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readReconciledAt(): number | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(RECONCILED_KEY);
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeReconciledAt(value: number): void {
  lastReconciledAt = value;
  try {
    localStorage.setItem(RECONCILED_KEY, String(value));
  } catch {
    /* private mode: the in-memory value still reports for this session */
  }
}

/** Latest recorded reconciliation, including writes in this session. */
export function getReconciledAt(): number | null {
  return lastReconciledAt;
}
