import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { connectLibrarySync } from "@flux/local-library/sync";
import { SyncClient, normalizeBackendUrl } from "@flux/sync-client/client";
import { SyncEngine, type SyncEngineState, type SyncStatus } from "@flux/sync-client/engine";
import { SYNC_PROTOCOL, type DeviceStart, type SyncRecord } from "@flux/sync-client/protocol";
import { localLibrary } from "@/core/library/local-runtime";
import { connectivity } from "@/shared/lib/connectivity";

/**
 * Optional cloud sync for watch progress and the watchlist.
 *
 * Off until the user connects a backend: the Flux Sync service by default
 * (the build's FLUX_SYNC_URL), or any custom server that speaks the Flux Sync
 * protocol (docs/SYNC.md) — changeable at any time from Settings → Sync. Nothing is loaded, scheduled
 * or sent while it is off, so it costs nothing for people who never use it.
 */

const CONFIG_KEY = "flux.sync.config";
const STATE_KEY = "flux.sync.state";
const TOKEN_KEY = "flux.sync.token";
const DEFERRED_KEY = "flux.sync.deferred";

/** The hosted Flux Sync service this build was made for, if any. */
export const defaultSyncUrl: string | null = (() => {
  const raw = Constants.expoConfig?.extra?.syncUrl;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return normalizeBackendUrl(raw);
  } catch {
    return null;
  }
})();

export function isDefaultServer(url: string | null | undefined) {
  return Boolean(url && defaultSyncUrl && url === defaultSyncUrl);
}

export interface SyncConfig {
  url: string;
  deviceId: string;
  /** How this device signed in. */
  method: "device" | "token";
  userId: string | null;
  linkedAt: number;
}

export interface SyncSnapshot {
  config: SyncConfig | null;
  status: SyncStatus;
  /** A browser sign-in waiting for approval: show the code and the link. */
  link: (DeviceStart & { url: string; expiresAt: number }) | null;
}

const idleStatus: SyncStatus = { phase: "stopped", pending: 0, lastSyncAt: null, error: null, nextAttemptAt: null };

let snapshot: SyncSnapshot = { config: null, status: idleStatus, link: null };
const listeners = new Set<() => void>();
let engine: SyncEngine | null = null;
let bridge: ReturnType<typeof connectLibrarySync> | null = null;
let teardown: (() => void)[] = [];
let linkAbort: { cancelled: boolean } | null = null;
let booted: Promise<void> | null = null;

function emit(patch: Partial<SyncSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

const stateStore = {
  async load(): Promise<SyncEngineState | null> {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) as SyncEngineState : null;
  },
  async save(state: SyncEngineState) {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
  },
};

const deferredStore = {
  async load(): Promise<SyncRecord[] | null> {
    const raw = await AsyncStorage.getItem(DEFERRED_KEY);
    return raw ? JSON.parse(raw) as SyncRecord[] : null;
  },
  async save(records: SyncRecord[]) {
    if (records.length) await AsyncStorage.setItem(DEFERRED_KEY, JSON.stringify(records));
    else await AsyncStorage.removeItem(DEFERRED_KEY);
  },
};

function newDeviceId() {
  return `m-${Crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

function deviceName() {
  if (Platform.OS === "android") return Platform.isTV ? "Flux on Android TV" : "Flux on Android";
  if (Platform.OS === "ios") return Platform.isPad ? "Flux on iPad" : Platform.isTV ? "Flux on Apple TV" : "Flux on iPhone";
  return `Flux on ${Platform.OS}`;
}

function stopEngine() {
  for (const off of teardown) off();
  teardown = [];
  engine?.stop();
  bridge?.dispose();
  engine = null;
  bridge = null;
}

function startEngine(config: SyncConfig, token: string, seed: boolean) {
  stopEngine();
  const client = new SyncClient({ baseUrl: config.url, token, deviceId: config.deviceId });
  const created = new SyncEngine({
    client,
    store: stateStore,
    apply: (records) => bridge?.apply(records),
  });
  engine = created;
  bridge = connectLibrarySync(localLibrary, created, { deferred: deferredStore });
  if (seed) bridge.seed();
  teardown.push(created.subscribe((status) => emit({ status })));
  // Push right before the app is suspended so a just-finished episode is not
  // stuck on this phone, and pull when it comes back.
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active" || state === "background") void created.syncNow();
  });
  teardown.push(() => appState.remove());
  let wasOnline = connectivity.getSnapshot();
  teardown.push(connectivity.subscribe(() => {
    const online = connectivity.getSnapshot();
    if (online && !wasOnline) void created.syncNow();
    wasOnline = online;
  }));
  void created.start();
}

async function saveConfig(config: SyncConfig | null) {
  if (config) await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  else await AsyncStorage.removeItem(CONFIG_KEY);
  emit({ config });
}

async function checkBackend(url: string, method: "device" | "token") {
  const client = new SyncClient({ baseUrl: url });
  const info = await client.info().catch(() => {
    throw new Error("That address is not a Flux Sync server, or it is offline.");
  });
  if (info.protocol !== SYNC_PROTOCOL) throw new Error("This sync server speaks a different protocol version. Update Flux or the server.");
  if (!info.auth.includes(method)) {
    throw new Error(method === "device" ? "This server does not offer account sign-in. Use an access token instead." : "This server does not accept access tokens.");
  }
  return client;
}

export const syncRuntime = {
  get: () => snapshot,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Resume sync on launch when it was enabled. Cheap no-op otherwise. */
  boot() {
    booted ??= (async () => {
      const raw = await AsyncStorage.getItem(CONFIG_KEY).catch(() => null);
      if (!raw) return;
      let config: SyncConfig;
      try {
        config = JSON.parse(raw) as SyncConfig;
      } catch {
        return;
      }
      const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
      emit({ config });
      if (token) startEngine(config, token, false);
      else emit({ status: { ...idleStatus, phase: "unauthorized", error: "Sign in again to keep syncing." } });
    })().catch(() => {});
    return booted;
  },

  /**
   * Start a browser sign-in. Shows the code and the sign-in link (the screen
   * offers copy / open / any other device's browser) — nothing opens on its
   * own. Resolves once this device is linked (or throws).
   */
  async link(input: string) {
    const url = normalizeBackendUrl(input);
    const client = await checkBackend(url, "device");
    const start = await client.startDeviceLink(deviceName());
    if (linkAbort) linkAbort.cancelled = true;
    linkAbort = { cancelled: false };
    const abort = linkAbort;
    emit({ link: { ...start, url, expiresAt: Date.now() + start.expiresIn * 1000 } });
    const deadline = Date.now() + start.expiresIn * 1000;
    try {
      while (!abort.cancelled && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(2, start.interval) * 1000));
        if (abort.cancelled) break;
        const granted = await client.pollDeviceLink(start.deviceCode).catch((error: unknown) => {
          // Network blips while the user is in the browser are expected.
          if (error instanceof Error && "transient" in error && (error as { transient: boolean }).transient) return null;
          throw error;
        });
        if (!granted) continue;
        await SecureStore.setItemAsync(TOKEN_KEY, granted.token);
        const config: SyncConfig = { url, deviceId: granted.deviceId, method: "device", userId: granted.userId, linkedAt: Date.now() };
        await stateStore.save({ version: 1, cursor: null, outbox: [], clockOffset: 0, lastSyncAt: null });
        await AsyncStorage.removeItem(DEFERRED_KEY).catch(() => {});
        await saveConfig(config);
        startEngine(config, granted.token, true);
        return;
      }
      if (!abort.cancelled) throw new Error("The sign-in code expired. Try again.");
    } finally {
      if (linkAbort === abort) {
        linkAbort = null;
        emit({ link: null });
      }
    }
  },

  cancelLink() {
    if (linkAbort) linkAbort.cancelled = true;
    linkAbort = null;
    emit({ link: null });
  },

  /** Self-hosted backends without accounts: sign in with a long access token. */
  async connectWithToken(input: string, token: string) {
    const url = normalizeBackendUrl(input);
    const secret = token.trim();
    if (secret.length < 24) throw new Error("Access tokens are at least 24 characters.");
    await checkBackend(url, "token");
    const config: SyncConfig = { url, deviceId: newDeviceId(), method: "token", userId: null, linkedAt: Date.now() };
    // Verify the token before saving anything.
    await new SyncClient({ baseUrl: url, token: secret, deviceId: config.deviceId }).sync({ cursor: null, changes: [], limit: 1 });
    await SecureStore.setItemAsync(TOKEN_KEY, secret);
    await stateStore.save({ version: 1, cursor: null, outbox: [], clockOffset: 0, lastSyncAt: null });
    await AsyncStorage.removeItem(DEFERRED_KEY).catch(() => {});
    await saveConfig(config);
    startEngine(config, secret, true);
  },

  syncNow() {
    return engine?.syncNow() ?? Promise.resolve();
  },

  /** Re-download everything from the backend (keeps pending local changes). */
  async resync() {
    const current = await stateStore.load();
    await stateStore.save({ version: 1, cursor: null, outbox: current?.outbox ?? [], clockOffset: current?.clockOffset ?? 0, lastSyncAt: null });
    const config = snapshot.config;
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (config && token) startEngine(config, token, false);
  },

  /** Turn sync off on this device. Local data stays exactly as it is. */
  async disconnect(options: { deleteCloudData?: boolean } = {}) {
    const config = snapshot.config;
    const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
    stopEngine();
    if (config && token) {
      const client = new SyncClient({ baseUrl: config.url, token, deviceId: config.deviceId, timeoutMs: 8000 });
      if (options.deleteCloudData) await client.deleteAccountData();
      else if (config.method === "device") await client.signOut().catch(() => {});
    }
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
    await AsyncStorage.multiRemove([STATE_KEY, DEFERRED_KEY]).catch(() => {});
    await saveConfig(null);
    emit({ status: idleStatus });
  },
};
