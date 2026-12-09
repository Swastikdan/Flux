/// Resolves the Flux API server for every client shape.
///
/// - Local/desktop builds talk to the server that served the page (same origin).
/// - A hosted web build has no backend of its own, so the viewer picks a server
///   address once and it is persisted on the device.
/// - `VITE_API_URL` can still seed a default address at build time.
///
/// The chosen address is stored in localStorage
/// the app's userData directory so it survives the dynamic local server port
/// changing between launches.
const STORAGE_KEY = "flux.api-base";
const CANDIDATES_KEY = "flux.api-candidates";

/** One remembered server address for the same Flux installation. */
export interface ServerCandidate {
  url: string;
  label: string;
  kind: "lan" | "remote" | "manual";
  /** Stable server identity from `/api/server/status`, when known. */
  serverId?: string;
  lastUsedAt?: string;
}

function envApiBase(): string {
  try {
    return typeof import.meta !== "undefined"
      ? String(import.meta.env?.VITE_API_URL ?? "").trim()
      : "";
  } catch {
    return "";
  }
}

const ENV_API_BASE = normalizeServerUrl(envApiBase());

/** The override is `undefined` until localStorage has been read. */
let override: string | null | undefined;

/** Normalise user input into a usable base URL, or return "" when invalid. */
export function normalizeServerUrl(raw: string): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) {
    return "";
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    ? value
    : `http://${value}`;

  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (!url.hostname) return "";
    url.hash = "";
    url.search = "";
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path || "/";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  );
}

export function isLoopbackServerUrl(raw: string): boolean {
  const url = normalizeServerUrl(raw);
  if (!url) return false;
  try {
    return isLoopbackHostname(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function isSecurePage(): boolean {
  return typeof window !== "undefined" && window.location.protocol === "https:";
}

function privateNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.endsWith(".local") || host.endsWith(".lan")) return true;
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);
}

/** Classify an address for the saved-server list. */
export function serverCandidateKind(raw: string): ServerCandidate["kind"] {
  const url = normalizeServerUrl(raw);
  if (!url) return "manual";
  try {
    return privateNetworkHost(new URL(url).hostname) ? "lan" : "remote";
  } catch {
    return "manual";
  }
}

function candidateLabel(url: string, kind: ServerCandidate["kind"]): string {
  if (kind === "lan") return "Local network";
  if (kind === "remote") return "Remote";
  return "Saved server";
}

function readCandidates(): ServerCandidate[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CANDIDATES_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((entry): ServerCandidate[] => {
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      const url = normalizeServerUrl(String(record.url ?? ""));
      if (!url) return [];
      const kind = record.kind === "lan" || record.kind === "remote" || record.kind === "manual"
        ? record.kind
        : serverCandidateKind(url);
      return [{
        url,
        label: typeof record.label === "string" && record.label.trim()
          ? record.label.trim().slice(0, 80)
          : candidateLabel(url, kind),
        kind,
        serverId: typeof record.serverId === "string" && record.serverId.trim()
          ? record.serverId.trim().slice(0, 120)
          : undefined,
        lastUsedAt: typeof record.lastUsedAt === "string" ? record.lastUsedAt : undefined,
      }];
    });
  } catch {
    return [];
  }
}

function writeCandidates(list: ServerCandidate[]): void {
  const capped = list.slice(0, 12);
  try {
    localStorage.setItem(CANDIDATES_KEY, JSON.stringify(capped));
  } catch {
    /* private mode / storage disabled */
  }
}

/** Saved addresses for this server, active address first. */
export function getServerCandidates(): ServerCandidate[] {
  const active = ensureOverrideLoaded();
  const list = readCandidates();
  if (active && !list.some((candidate) => candidate.url === active)) {
    const kind = serverCandidateKind(active);
    list.unshift({ url: active, label: candidateLabel(active, kind), kind, lastUsedAt: new Date().toISOString() });
  }
  return list.sort((a, b) => {
    if (a.url === active) return -1;
    if (b.url === active) return 1;
    return String(b.lastUsedAt ?? "").localeCompare(String(a.lastUsedAt ?? ""));
  });
}

/** Remember an address so it can be offered after a network change. */
export function rememberServerCandidate(
  raw: string,
  label?: string,
  serverId?: string,
): ServerCandidate | null {
  const url = normalizeServerUrl(raw);
  if (!url) return null;
  const kind = serverCandidateKind(url);
  const list = readCandidates();
  const existing = list.find((candidate) => candidate.url === url);
  const entry: ServerCandidate = {
    url,
    label: label?.trim().slice(0, 80) || existing?.label || candidateLabel(url, kind),
    kind,
    serverId: serverId?.trim().slice(0, 120) || existing?.serverId,
    lastUsedAt: new Date().toISOString(),
  };
  writeCandidates([entry, ...list.filter((candidate) => candidate.url !== url)]);
  return entry;
}

export function forgetServerCandidate(raw: string): void {
  const url = normalizeServerUrl(raw);
  if (!url) return;
  writeCandidates(readCandidates().filter((candidate) => candidate.url !== url));
}

function readLocalOverride(): string {
  try {
    return normalizeServerUrl(localStorage.getItem(STORAGE_KEY) ?? "");
  } catch {
    return "";
  }
}

function writeLocalOverride(url: string): void {
  try {
    if (url) localStorage.setItem(STORAGE_KEY, url);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode / storage disabled */
  }
}

function ensureOverrideLoaded(): string {
  if (override === undefined) {
    override = readLocalOverride();
  }
  const value = override ?? "";
  return value;
}

/** The user-picked server address, or "" when following the default. */
export function getServerOverride(): string {
  return ensureOverrideLoaded();
}

/** Whether an explicit server address is stored on this device. */
export function hasServerOverride(): boolean {
  return Boolean(getServerOverride());
}

/** The address every API, image, subtitle and stream URL should use. */
export function getApiBase(): string {
  const saved = ensureOverrideLoaded();
  if (saved) return saved;
  if (ENV_API_BASE) return ENV_API_BASE;
  if (typeof window !== "undefined" && window.location.origin) {
    return normalizeServerUrl(window.location.origin) || window.location.origin;
  }
  return "http://127.0.0.1:8765";
}

/** The server this app talks to. */
export function getConfiguredServerBase(): string {
  return getApiBase();
}

/** Save a server address and make it effective immediately. */
export function setServerUrl(raw: string): string {
  const url = normalizeServerUrl(raw);
  override = url;
  writeLocalOverride(url);
  if (url) rememberServerCandidate(url);
  return url;
}

/** Save an address and make it the active server. */
export async function activateServerUrl(raw: string): Promise<string> {
  const url = normalizeServerUrl(raw);
  override = url;
  writeLocalOverride(url);
  if (url) rememberServerCandidate(url);
  return url;
}

/** Forget the explicit address and fall back to env / same-origin. */
export function clearServerUrl(): void {
  override = "";
  writeLocalOverride("");
}
