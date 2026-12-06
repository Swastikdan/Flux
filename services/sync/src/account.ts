/** Signed-in device list, device revocation, account deletion and last-seen tracking. */
import type { Principal } from "@/auth";
import type { Env, ExecutionContextLike } from "@/env";
import { json } from "@/http";

export async function listDevices(env: Env, principal: Principal) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, created_at, last_seen_at FROM devices WHERE user_id = ? ORDER BY created_at DESC",
  ).bind(principal.userId).all<{ id: string; name: string; created_at: number; last_seen_at: number | null }>();
  return json({ devices: results.map((d) => ({
    id: d.id, name: d.name, createdAt: d.created_at, lastSeenAt: d.last_seen_at, current: d.id === principal.deviceId,
  })) });
}

/** Revokes one device (`current` means the caller's own). */
export async function revokeDevice(env: Env, principal: Principal, id: string) {
  const target = id === "current" ? principal.deviceId : id;
  await env.DB.prepare("DELETE FROM devices WHERE id = ? AND user_id = ?").bind(target, principal.userId).run();
  return json({ ok: true });
}

/** Deletes every record, device and pending code for the account. */
export async function deleteAccount(env: Env, principal: Principal) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM records WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM devices WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM device_codes WHERE user_id = ?").bind(principal.userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(principal.userId),
  ]);
  return json({ ok: true });
}

/** Updates a device's last-seen time at most hourly, after the response. */
export function touch(env: Env, ctx: ExecutionContextLike | undefined, principal: Principal) {
  if (principal.via !== "device") return;
  const now = Date.now();
  const write = env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)")
    .bind(now, principal.deviceId, now - 3600_000).run().catch(() => undefined);
  if (ctx) ctx.waitUntil(write);
}
