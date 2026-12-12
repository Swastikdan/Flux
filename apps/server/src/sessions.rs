//! Playback sessions for the admin dashboard: one row per device, refreshed
//! by the progress heartbeat. Admins can request a stop.

use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::http::Ctx;

fn client(ctx: &Ctx) -> Option<String> {
    ctx.header("user-agent")
        .map(|u| u.chars().take(220).collect())
}

/// Start or refresh a session when a play manifest is requested.
pub fn begin(
    ctx: &Ctx,
    file_id: Option<i64>,
    item_id: Option<i64>,
    position: f64,
    duration: Option<f64>,
) {
    let Some(user) = ctx.user() else { return };
    let device = crate::auth::request_device(&ctx.headers);
    let device_id = device.as_ref().map(|d| d.id);
    let ip = device.as_ref().and_then(|d| d.last_ip.clone());
    let conn = db::conn();
    let active = db::one(
        &conn,
        "SELECT id FROM playback_sessions WHERE user_id = ? AND device_id IS ? AND status IN ('playing','paused') AND updated_at > datetime('now', '-5 minutes') ORDER BY id DESC LIMIT 1",
        (user.id, device_id),
    );
    if let Some(row) = active {
        db::exec(
            &conn,
            "UPDATE playback_sessions SET file_id = COALESCE(?, file_id), item_id = COALESCE(?, item_id), position_seconds = ?, duration_seconds = COALESCE(?, duration_seconds),
               paused = 0, status = 'playing', client = COALESCE(?, client), ip = COALESCE(?, ip), updated_at = datetime('now') WHERE id = ?",
            rusqlite::params![file_id, item_id, position.max(0.0), duration, client(ctx), ip, row.id()],
        );
        return;
    }
    db::exec(
        &conn,
        "INSERT INTO playback_sessions (user_id, device_id, item_id, file_id, position_seconds, duration_seconds, paused, status, client, ip) VALUES (?,?,?,?,?,?,0,'playing',?,?)",
        rusqlite::params![
            user.id,
            device_id,
            item_id,
            file_id,
            position.max(0.0),
            duration,
            client(ctx),
            ip
        ],
    );
    db::exec(
        &conn,
        "DELETE FROM playback_sessions WHERE updated_at < datetime('now', '-14 days')",
        [],
    );
}

/// Refresh from `/api/progress`; returns whether an admin asked to stop.
pub fn report(
    ctx: &Ctx,
    item_id: Option<i64>,
    position: f64,
    duration: Option<f64>,
    played: bool,
    paused: bool,
) -> bool {
    let Some(user) = ctx.user() else { return false };
    let device = crate::auth::request_device(&ctx.headers);
    let device_id = device.as_ref().map(|d| d.id);
    let ip = device.as_ref().and_then(|d| d.last_ip.clone());
    let status = if played {
        "ended"
    } else if paused {
        "paused"
    } else {
        "playing"
    };
    let paused_flag = (paused && !played) as i64;
    let conn = db::conn();
    let row = db::one(
        &conn,
        "SELECT * FROM playback_sessions WHERE user_id = ? AND device_id IS ? AND updated_at > datetime('now', '-12 hours') ORDER BY id DESC LIMIT 1",
        (user.id, device_id),
    );
    if let Some(row) = row {
        if row.truthy("stop_requested") {
            db::exec(
                &conn,
                "UPDATE playback_sessions SET stop_requested = 0, status = 'stopped', updated_at = datetime('now') WHERE id = ?",
                [row.id()],
            );
            return true;
        }
        db::exec(
            &conn,
            "UPDATE playback_sessions SET item_id = COALESCE(?, item_id), position_seconds = ?, duration_seconds = COALESCE(?, duration_seconds), paused = ?, status = ?,
               stop_requested = 0, client = COALESCE(?, client), ip = COALESCE(?, ip), updated_at = datetime('now') WHERE id = ?",
            rusqlite::params![item_id, position.max(0.0), duration, paused_flag, status, client(ctx), ip, row.id()],
        );
        return false;
    }
    db::exec(
        &conn,
        "INSERT INTO playback_sessions (user_id, device_id, item_id, file_id, position_seconds, duration_seconds, paused, status, client, ip) VALUES (?,?,?,NULL,?,?,?,?,?,?)",
        rusqlite::params![
            user.id,
            device_id,
            item_id,
            position.max(0.0),
            duration,
            paused_flag,
            status,
            client(ctx),
            ip
        ],
    );
    false
}

pub fn list() -> Value {
    let conn = db::conn();
    db::exec(
        &conn,
        "UPDATE playback_sessions SET status = 'ended' WHERE status IN ('playing','paused') AND updated_at < datetime('now', '-15 minutes')",
        [],
    );
    let recent: std::collections::HashSet<i64> = db::all(
        &conn,
        "SELECT id FROM playback_sessions WHERE status IN ('playing','paused') AND updated_at > datetime('now', '-3 minutes')",
        [],
    )
    .iter()
    .map(|r| r.id())
    .collect();
    let rows = db::all(
        &conn,
        "SELECT s.*, u.username, d.name AS device_name, d.last_ip, i.name AS item_name, i.kind AS item_kind, i.parent_id, i.season_number, i.episode_number, p.name AS parent_name
         FROM playback_sessions s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN auth_devices d ON d.id = s.device_id
         LEFT JOIN items i ON i.id = s.item_id LEFT JOIN items p ON p.id = i.parent_id
         WHERE s.updated_at > datetime('now', '-24 hours') ORDER BY s.updated_at DESC, s.id DESC LIMIT 100",
        [],
    );
    let sessions: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.id(),
                "userId": r.i64("user_id"),
                "username": r.str("username").unwrap_or_else(|| "Deleted account".into()),
                "deviceId": r.i64("device_id"),
                "deviceName": r.str("device_name"),
                "itemId": r.i64("item_id"),
                "itemTitle": r.str("item_name"),
                "itemKind": r.str("item_kind"),
                "parentTitle": r.str("parent_name"),
                "seasonNumber": r.i64("season_number"),
                "episodeNumber": r.i64("episode_number"),
                "fileId": r.i64("file_id"),
                "position": r.f64("position_seconds").unwrap_or(0.0),
                "duration": r.f64("duration_seconds"),
                "paused": r.truthy("paused"),
                "status": r.str("status").unwrap_or_else(|| "ended".into()),
                "stopRequested": r.truthy("stop_requested"),
                "client": r.str("client"),
                "ip": r.str("ip").or_else(|| r.str("last_ip")),
                "startedAt": r.str("started_at").unwrap_or_default(),
                "updatedAt": r.str("updated_at").unwrap_or_default(),
                "active": recent.contains(&r.id()),
            })
        })
        .collect();
    let active = sessions
        .iter()
        .filter(|s| s["active"] == json!(true))
        .count();
    json!({ "sessions": sessions, "active": active, "liveEncodes": { "active": crate::quality::active(), "max": crate::quality::max_live() } })
}

pub fn stop(id: i64) -> bool {
    let conn = db::conn();
    if db::one(&conn, "SELECT id FROM playback_sessions WHERE id = ? AND status IN ('playing','paused','stopped')", [id]).is_none() {
        return false;
    }
    db::exec(
        &conn,
        "UPDATE playback_sessions SET status = 'stopped', stop_requested = 1, updated_at = datetime('now') WHERE id = ?",
        [id],
    );
    true
}

pub fn stop_device(device_id: i64) {
    let conn = db::conn();
    db::exec(
        &conn,
        "UPDATE playback_sessions SET status = 'stopped', stop_requested = 1, updated_at = datetime('now') WHERE device_id = ? AND status IN ('playing','paused')",
        [device_id],
    );
}

pub fn stop_user(user_id: i64) {
    let conn = db::conn();
    db::exec(
        &conn,
        "UPDATE playback_sessions SET status = 'stopped', stop_requested = 1, updated_at = datetime('now') WHERE user_id = ? AND status IN ('playing','paused')",
        [user_id],
    );
}
