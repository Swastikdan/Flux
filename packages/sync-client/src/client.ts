import {
  SYNC_PROTOCOL,
  type DeviceStart,
  type DeviceSummary,
  type DeviceToken,
  type SyncInfo,
  type SyncRequest,
  type SyncResponse,
} from "./protocol";

export type FetchLike = (input: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; headers?: { get(name: string): string | null } }>;

export class SyncHttpError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter: number | null = null) {
    super(message);
    this.name = "SyncHttpError";
  }
  /** The backend no longer accepts this device's credential. */
  get unauthorized() {
    return this.status === 401 || this.status === 403;
  }
  /** Worth retrying later with backoff. */
  get transient() {
    return this.status === 0 || this.status === 408 || this.status === 425 || this.status === 429 || this.status >= 500;
  }
}

export interface SyncClientOptions {
  /** Backend base URL, e.g. `https://sync.example.workers.dev`. */
  baseUrl: string;
  /** Bearer credential: a device token, a self-host token or a Clerk session JWT. */
  token?: string | (() => string | null | Promise<string | null>);
  /**
   * Stable per-install id (8–64 of `A-Z a-z 0-9 _ -`). Lets several devices that
   * share one self-host token or Clerk session still see each other's changes.
   */
  deviceId?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** Normalize and validate a user-entered backend URL. HTTPS is required off-loopback. */
export function normalizeBackendUrl(input: string): string {
  const raw = input.trim();
  if (!raw) throw new Error("Enter a sync server address.");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error("That sync server address is not a valid URL.");
  }
  const loopback = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Sync servers must use HTTPS.");
  }
  if (url.username || url.password) throw new Error("Do not put credentials in the sync server address.");
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

export class SyncClient {
  readonly baseUrl: string;
  private readonly fetcher: FetchLike;
  private readonly timeoutMs: number;
  constructor(private readonly options: SyncClientOptions) {
    this.baseUrl = normalizeBackendUrl(options.baseUrl);
    const globalFetch = (globalThis as { fetch?: FetchLike }).fetch;
    const fetcher = options.fetch ?? globalFetch;
    if (!fetcher) throw new Error("fetch is unavailable");
    this.fetcher = fetcher;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  private async credential() {
    const token = this.options.token;
    return typeof token === "function" ? await token() : token ?? null;
  }

  private async request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json", "Flux-Sync-Protocol": String(SYNC_PROTOCOL) };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.options.deviceId) headers["Flux-Device-Id"] = this.options.deviceId;
    if (auth) {
      const token = await this.credential();
      if (!token) throw new SyncHttpError(401, "Sign in to sync.");
      headers.Authorization = `Bearer ${token}`;
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller?.signal,
      });
    } catch (error) {
      throw new SyncHttpError(0, error instanceof Error && error.name === "AbortError"
        ? "The sync server did not answer in time." : "Could not reach the sync server.");
    } finally {
      if (timer) clearTimeout(timer);
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message = typeof payload === "object" && payload && "error" in payload && typeof payload.error === "string"
        ? payload.error : `Sync server error (${response.status}).`;
      const retry = Number(response.headers?.get("Retry-After") ?? NaN);
      throw new SyncHttpError(response.status, message, Number.isFinite(retry) ? retry : null);
    }
    return payload as T;
  }

  info() {
    return this.request<SyncInfo>("GET", "/v1/info", undefined, false);
  }

  /** Begin a device sign-in: show `userCode` and open `verificationUriComplete`. */
  startDeviceLink(name: string) {
    return this.request<DeviceStart>("POST", "/v1/device/start", { name: name.slice(0, 64) }, false);
  }

  /** Poll a device sign-in. Resolves null while the user has not approved yet. */
  async pollDeviceLink(deviceCode: string): Promise<DeviceToken | null> {
    try {
      return await this.request<DeviceToken>("POST", "/v1/device/token", { deviceCode }, false);
    } catch (error) {
      if (error instanceof SyncHttpError && error.status === 428) return null;
      throw error;
    }
  }

  sync(request: SyncRequest) {
    return this.request<SyncResponse>("POST", "/v1/sync", request);
  }

  devices() {
    return this.request<{ devices: DeviceSummary[] }>("GET", "/v1/devices");
  }

  revokeDevice(id: string) {
    return this.request<{ ok: true }>("DELETE", `/v1/devices/${encodeURIComponent(id)}`);
  }

  /** Sign this device out: revokes the current credential on the backend. */
  signOut() {
    return this.request<{ ok: true }>("DELETE", "/v1/devices/current");
  }

  /** Permanently delete every synced record and device of this account. */
  deleteAccountData() {
    return this.request<{ ok: true }>("DELETE", "/v1/account");
  }
}
