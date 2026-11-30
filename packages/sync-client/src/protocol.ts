/**
 * Flux Sync protocol, version 1.
 *
 * Every synced fact is a small record addressed by `(kind, key)`. Records are
 * last-writer-wins on `(updatedAt, deviceId)`, so any backend that stores one
 * row per `(user, kind, key)` and hands out a monotonic per-user `seq` can
 * implement it. The reference backend lives in `services/sync` (Cloudflare
 * Worker + D1); `docs/SYNC.md` is the normative description.
 *
 * Kinds are open-ended: a backend stores unknown kinds verbatim, so clients
 * can add new synced data without a backend release.
 */

export const SYNC_PROTOCOL = 1;

/**
 * Kinds the first-party clients write today. Each per-title flag is its own
 * kind so concurrent edits of different flags never overwrite each other.
 */
export type KnownKind =
  /** Resume position / played flag for one playable title (movie or episode). Value: `ProgressValue`. */
  | "progress"
  /** Title is on the watchlist. Value: `true`; removal is a tombstone. */
  | "watchlist"
  /** Title is a favorite. Value: `true`; removal is a tombstone. */
  | "favorite"
  /** Title is hidden from browse surfaces. Value: `true`; removal is a tombstone. */
  | "hidden"
  /** 1–5 star rating. Value: number; removal is a tombstone. */
  | "rating"
  /** A user collection keyed by a client-generated id. Value: `CollectionValue`. */
  | "collection"
  /** A client preference, keyed by preference name. */
  | "pref";

export interface ProgressValue {
  position: number;
  duration: number | null;
  played: boolean;
}

export interface CollectionValue {
  name: string;
  description?: string | null;
  /** Ordered title keys (see `keys.ts`). */
  items: string[];
}

export interface SyncRecord<V = unknown> {
  kind: string;
  key: string;
  /** JSON value; ignored when `deleted` is true. */
  value: V | null;
  /** Milliseconds since the epoch, on the server-corrected clock. */
  updatedAt: number;
  /** Tombstone: the record was removed. */
  deleted?: boolean;
  /** Writer device. Filled in by the backend on records it returns. */
  deviceId?: string;
}

export interface SyncRequest {
  /** Opaque cursor from the last response, or null for a full pull. */
  cursor: string | null;
  changes: SyncRecord[];
  /** Upper bound on returned changes; the backend may return fewer. */
  limit?: number;
}

export interface SyncResponse {
  cursor: string;
  /** Records changed since the request cursor, plus winners of rejected writes. */
  changes: SyncRecord[];
  /** Number of pushed changes the backend stored. */
  accepted: number;
  /** More changes are waiting: call again with the new cursor. */
  more: boolean;
  /** Backend clock (ms) so clients can correct for device clock skew. */
  serverTime: number;
}

export interface SyncInfo {
  protocol: number;
  name: string;
  /** Sign-in methods this backend accepts. */
  auth: Array<"device" | "clerk" | "token">;
  /** Page that approves a device code, when `device` is offered. */
  linkUrl?: string;
  limits: { maxChanges: number; maxValueBytes: number; maxKeyLength: number };
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  /** `verificationUri` with the code pre-filled. */
  verificationUriComplete: string;
  interval: number;
  expiresIn: number;
}

export interface DeviceToken {
  token: string;
  deviceId: string;
  userId: string;
}

export interface DeviceSummary {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number | null;
  current: boolean;
}

export const LIMITS = {
  maxChanges: 500,
  maxValueBytes: 16 * 1024,
  maxKeyLength: 256,
  maxKindLength: 32,
} as const;

export const KIND_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/** Validate one record. Returns a reason string when the record is invalid. */
export function invalidRecord(record: unknown): string | null {
  if (typeof record !== "object" || record === null) return "record must be an object";
  const r = record as Partial<SyncRecord>;
  if (typeof r.kind !== "string" || !KIND_PATTERN.test(r.kind)) return "invalid kind";
  if (typeof r.key !== "string" || !r.key || r.key.length > LIMITS.maxKeyLength) return "invalid key";
  if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt) || r.updatedAt <= 0) return "invalid updatedAt";
  if (r.deleted !== undefined && typeof r.deleted !== "boolean") return "invalid deleted";
  if (!r.deleted) {
    if (r.value === undefined) return "missing value";
    if (JSON.stringify(r.value).length > LIMITS.maxValueBytes) return "value too large";
  }
  return null;
}

/** Last-writer-wins comparison shared by clients and backends. */
export function newer(a: Pick<SyncRecord, "updatedAt" | "deviceId">, b: Pick<SyncRecord, "updatedAt" | "deviceId">) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return (a.deviceId ?? "") > (b.deviceId ?? "");
}

export function recordId(kind: string, key: string) {
  return `${kind}\u0000${key}`;
}
