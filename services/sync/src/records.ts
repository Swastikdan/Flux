/**
 * `POST /v1/sync`: push and pull in one D1 batch. Last writer wins on
 * (updatedAt, deviceId); rejected writes get the winning record back.
 */
import { KIND_PATTERN, LIMITS, invalidRecord, type SyncRecord, type SyncResponse } from "../../../packages/sync-client/src/protocol";
import type { Principal } from "./auth";
import type { Env } from "./env";
import { ensureUser, HttpError, json, limit, readJson } from "./http";

/** Future timestamps are clamped so one device with a fast clock cannot win forever. */
const MAX_FUTURE = 5 * 60_000;
const MAX_PULL = 1000;

interface Row {
  kind: string; key: string; value: string | null; deleted: number; updated_at: number; device_id: string; seq: number;
}

function toRecord(row: Row): SyncRecord {
  let value: unknown = null;
  if (!row.deleted && row.value !== null) {
    try {
      value = JSON.parse(row.value);
    } catch {
      value = null;
    }
  }
  return {
    kind: row.kind, key: row.key, value, updatedAt: row.updated_at, deviceId: row.device_id,
    ...(row.deleted ? { deleted: true } : {}),
  };
}

function parseCursor(input: unknown) {
  if (input === null || input === undefined || input === "") return 0;
  const value = typeof input === "string" && /^\d{1,15}$/.test(input) ? Number(input) : NaN;
  if (!Number.isSafeInteger(value)) throw new HttpError(400, "Invalid cursor.");
  return value;
}

export async function sync(request: Request, env: Env, principal: Principal): Promise<Response> {
  await limit(env, `sync:${principal.userId}`);
  const body = await readJson(request);
  const cursor = parseCursor(body.cursor);
  const pullLimit = Math.max(1, Math.min(MAX_PULL, Number(body.limit) || 500));
  const input = Array.isArray(body.changes) ? body.changes : [];
  if (input.length > LIMITS.maxChanges) throw new HttpError(413, `Send at most ${LIMITS.maxChanges} changes per request.`);
  const now = Date.now();

  // Validate, clamp and de-duplicate (newest wins within one request).
  const pending = new Map<string, [string, string, string | null, number, number]>();
  for (const candidate of input) {
    if (invalidRecord(candidate)) continue;
    const record = candidate as SyncRecord;
    if (!KIND_PATTERN.test(record.kind)) continue;
    const updatedAt = Math.min(Math.floor(record.updatedAt), now + MAX_FUTURE);
    const id = `${record.kind}\u0000${record.key}`;
    const previous = pending.get(id);
    if (previous && previous[4] >= updatedAt) continue;
    pending.set(id, [record.kind, record.key, record.deleted ? null : JSON.stringify(record.value), record.deleted ? 1 : 0, updatedAt]);
  }
  const rows = [...pending.values()];

  const statements = [ensureUser(env, principal.userId)];
  let accepted = 0;
  let rejectedStatement = -1;
  let acceptedStatement = -1;
  if (rows.length) {
    // seq values: the counter is bumped by n, then row i takes (seq - n + 1 + i).
    const payload = JSON.stringify(rows.map((row, index) => [...row, rows.length - 1 - index]));
    statements.push(
      env.DB.prepare("UPDATE users SET seq = seq + ? WHERE id = ?").bind(rows.length, principal.userId),
      env.DB.prepare(`
        INSERT INTO records (user_id, kind, key, value, deleted, updated_at, device_id, seq)
        SELECT ?1, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'),
               json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]'), ?2,
               (SELECT seq FROM users WHERE id = ?1) - json_extract(j.value, '$[5]')
        FROM json_each(?3) AS j WHERE true
        ON CONFLICT (user_id, kind, key) DO UPDATE SET
          value = excluded.value, deleted = excluded.deleted, updated_at = excluded.updated_at,
          device_id = excluded.device_id, seq = excluded.seq
        WHERE excluded.updated_at > records.updated_at
           OR (excluded.updated_at = records.updated_at AND excluded.device_id > records.device_id)
        RETURNING kind, key`).bind(principal.userId, principal.deviceId, payload),
    );
    acceptedStatement = statements.length - 1;
    // Rejected writes: send the winning record back so the client converges.
    statements.push(env.DB.prepare(`
      SELECT r.kind, r.key, r.value, r.deleted, r.updated_at, r.device_id, r.seq
      FROM json_each(?2) AS j
      JOIN records r ON r.user_id = ?1 AND r.kind = json_extract(j.value, '$[0]') AND r.key = json_extract(j.value, '$[1]')
      WHERE r.device_id <> ?3 AND r.seq <= ?4`)
      .bind(principal.userId, payload, principal.deviceId, cursor));
    rejectedStatement = statements.length - 1;
  }
  // Pull and read the counter in the same transaction so no write can slip between.
  statements.push(
    env.DB.prepare(`SELECT kind, key, value, deleted, updated_at, device_id, seq FROM records
                    WHERE user_id = ? AND seq > ? AND device_id <> ? ORDER BY seq LIMIT ?`)
      .bind(principal.userId, cursor, principal.deviceId, pullLimit + 1),
    env.DB.prepare("SELECT seq FROM users WHERE id = ?").bind(principal.userId),
  );
  const results = await env.DB.batch<Row & { seq: number }>(statements);
  const pulled = results[results.length - 2]!.results as Row[];
  const head = Number((results[results.length - 1]!.results[0] as { seq?: number } | undefined)?.seq ?? 0);
  if (acceptedStatement >= 0) accepted = results[acceptedStatement]!.results.length;
  const more = pulled.length > pullLimit;
  const page = more ? pulled.slice(0, pullLimit) : pulled;
  const changes = page.map(toRecord);
  if (rejectedStatement >= 0) changes.push(...(results[rejectedStatement]!.results as Row[]).map(toRecord));
  const response: SyncResponse = {
    cursor: String(more ? page[page.length - 1]!.seq : Math.max(head, cursor)),
    changes, accepted, more, serverTime: Date.now(),
  };
  return json(response);
}
