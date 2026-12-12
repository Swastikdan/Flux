//! Per-user visibility (library / folder / item rules plus age limits) and the
//! global guard that decides which API calls a viewer may make.

use once_cell::sync::Lazy;
use regex::Regex;
use rusqlite::Connection;

use crate::accounts::User;
use crate::db::{self, Row, RowExt};

/// Age for a certification label, or `None` when unrated/unknown.
pub fn certification_age(value: Option<&str>) -> Option<i64> {
    let label = value?.trim().to_uppercase();
    let mapped = match label.as_str() {
        "U" | "G" | "TV-Y" | "TV-G" => Some(0),
        "TV-Y7" => Some(7),
        "PG" | "TV-PG" => Some(10),
        "UA" | "U/A" | "PG-13" => Some(13),
        "TV-14" => Some(14),
        "R" => Some(17),
        "A" | "NC-17" | "TV-MA" | "S" => Some(18),
        _ => None,
    };
    if mapped.is_some() {
        return mapped;
    }
    static AGE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"^(?:U/?A\s*)?(0|6|7|9|12|13|14|15|16|17|18|21)(?:A|\+)?$").unwrap()
    });
    AGE.captures(&label).and_then(|c| c[1].parse().ok())
}

fn folder_matches(file: &str, folder: &str) -> bool {
    let root = folder.trim_end_matches('/');
    file == root || file.starts_with(&format!("{root}/"))
}

fn rule_matches(rule: &Row, chain: &[Row], files: &[String]) -> bool {
    let target = rule.str("target").unwrap_or_default();
    match rule.str("scope").as_deref() {
        Some("library") => {
            chain
                .first()
                .and_then(|i| i.i64("library_id"))
                .map(|l| l.to_string())
                == Some(target)
        }
        Some("item") => chain.iter().any(|i| {
            i.id().to_string() == target || i.str("public_id").as_deref() == Some(&target)
        }),
        _ => files.iter().any(|f| folder_matches(f, &target)),
    }
}

pub fn can_access_item(conn: &Connection, user: Option<&User>, item_id: i64) -> bool {
    let Some(user) = user else { return false };
    if user.disabled {
        return false;
    }
    if user.role == "admin" {
        return true;
    }
    let rules = db::all(
        conn,
        "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
        [user.id],
    );
    can_access_item_with_rules(conn, user, item_id, &rules)
}

/// Filter a batch of item IDs while loading `access_rules` only once per user.
pub fn filter_accessible_items(conn: &Connection, user: Option<&User>, rows: Vec<Row>) -> Vec<Row> {
    let Some(user) = user else { return rows };
    if user.disabled {
        return Vec::new();
    }
    if user.role == "admin" {
        return rows;
    }
    let rules = db::all(
        conn,
        "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
        [user.id],
    );
    rows.into_iter()
        .filter(|r| can_access_item_with_rules(conn, user, r.id(), &rules))
        .collect()
}

fn can_access_item_with_rules(conn: &Connection, user: &User, item_id: i64, rules: &[Row]) -> bool {
    let mut chain: Vec<Row> = Vec::new();
    let mut id = Some(item_id);
    for _ in 0..20 {
        let Some(current) = id else { break };
        let Some(item) = db::one(
            conn,
            "SELECT i.*,m.certification FROM items i LEFT JOIN item_metadata m ON m.item_id=i.id WHERE i.id=?",
            [current],
        ) else {
            return false;
        };
        id = item.i64("parent_id");
        chain.push(item);
    }
    if id.is_some() || chain.is_empty() {
        return false;
    }
    let mut unrated_blocked = false;
    if let Some(max) = user.max_age {
        let ages: Vec<i64> = chain
            .iter()
            .filter_map(|i| certification_age(i.str("certification").as_deref()))
            .collect();
        unrated_blocked = ages.is_empty() && user.block_unrated;
        if ages.iter().max().is_some_and(|a| *a > max) {
            return false;
        }
    }
    let placeholders = vec!["?"; chain.len()].join(",");
    let ids: Vec<i64> = chain.iter().map(|i| i.id()).collect();
    let files: Vec<String> = db::all(
        conn,
        &format!("SELECT path FROM media_files WHERE item_id IN ({placeholders})"),
        rusqlite::params_from_iter(ids),
    )
    .iter()
    .filter_map(|r| r.str("path"))
    .collect();
    let matching: Vec<&Row> = rules
        .iter()
        .filter(|r| rule_matches(r, &chain, &files))
        .collect();
    if matching.iter().any(|r| !r.truthy("allowed")) {
        return false;
    }
    let kind = chain[0].str("kind").unwrap_or_default();
    let container = kind == "series" || kind == "season";
    if unrated_blocked && !container {
        return false;
    }
    if !unrated_blocked && matching.iter().any(|r| r.truthy("allowed")) {
        return true;
    }
    if container {
        return db::all(conn, "SELECT id FROM items WHERE parent_id=?", [item_id])
            .iter()
            .any(|child| can_access_item_with_rules(conn, user, child.id(), rules));
    }
    false
}

/// A folder grant must not expose another version of a title from an unshared folder.
pub fn can_access_file(conn: &Connection, user: Option<&User>, file_id: i64) -> bool {
    let Some(file) = db::one(conn, "SELECT * FROM media_files WHERE id=?", [file_id]) else {
        return false;
    };
    let Some(u) = user else { return false };
    if !can_access_item(conn, Some(u), file.i64("item_id").unwrap_or(0)) {
        return false;
    }
    if u.role == "admin" {
        return true;
    }
    let chain = db::all(
        conn,
        "WITH RECURSIVE lineage AS (
           SELECT id,parent_id,public_id,library_id FROM items WHERE id=?
           UNION SELECT i.id,i.parent_id,i.public_id,i.library_id FROM items i JOIN lineage ON i.id=lineage.parent_id
         ) SELECT * FROM lineage",
        [file.i64("item_id").unwrap_or(0)],
    );
    let path = file.str("path").unwrap_or_default();
    db::all(
        conn,
        "SELECT scope,target FROM access_rules WHERE user_id=? AND allowed=1",
        [u.id],
    )
    .iter()
    .any(|rule| {
        let target = rule.str("target").unwrap_or_default();
        match rule.str("scope").as_deref() {
            Some("library") => file.i64("library_id").map(|l| l.to_string()) == Some(target),
            Some("item") => chain.iter().any(|i| {
                i.id().to_string() == target || i.str("public_id").as_deref() == Some(&target)
            }),
            _ => folder_matches(&path, &target),
        }
    })
}

/// SQL predicate restricting `column` to titles the user may see.
pub fn access_sql(conn: &Connection, user: Option<&User>, column: &str) -> String {
    match user {
        None => "1=1".into(),
        Some(u) if u.role == "admin" => "1=1".into(),
        Some(u) if u.disabled => "0=1".into(),
        Some(u) => {
            let rules = db::all(
                conn,
                "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
                [u.id],
            );
            let ids: Vec<String> = db::all(conn, "SELECT id FROM items", [])
                .iter()
                .map(|r| r.id())
                .filter(|id| can_access_item_with_rules(conn, u, *id, &rules))
                .map(|id| id.to_string())
                .collect();
            if ids.is_empty() {
                "0=1".into()
            } else {
                format!("{column} IN ({})", ids.join(","))
            }
        }
    }
}

static VIEWER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^/api/(?:home|history|items(?:/[^/]+)?(?:/similar)?|search|libraries(?:/\d+)?|play/\d+|playability/\d+|skip-segments/\d+|stream/\d+(?:/[^/]+){0,2}|download/\d+(?:/info)?|images/\d+|people/\d+(?:/photo)?|trickplay/\d+/[^/]+|subtitles/\d+(?:/[^/]+)?)/?$").unwrap()
});
static FILE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"^/api/(?:play|playability|skip-segments|stream|download|trickplay|subtitles)/(\d+)",
    )
    .unwrap()
});
static IMAGE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/images/(\d+)").unwrap());
static ITEM: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/(?:items|watch)/([^/]+)").unwrap());
static PERSON: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/people/(\d+)").unwrap());
static PLAYED: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/watch/\d+/played$").unwrap());
static WATCH: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/watch/\d+$").unwrap());
static HISTORY: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/history(?:/\d+)?$").unwrap());
static FLAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/api/items/\d+/flags$").unwrap());
static SUBTITLE_DOWNLOAD: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/subtitles/\d+/download$").unwrap());
static SKIP_BEHAVIOR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/skip-segments/\d+/behavior$").unwrap());
static COLLECTIONS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/collections(?:/-?\d+)?(?:/items/\d+)?$").unwrap());

pub enum Denied {
    SignIn,
    Admin,
    NotFound,
}

/// Viewer endpoints are listed explicitly; everything else is admin-only.
pub fn guard(method: &str, path: &str, user: Option<&User>) -> Result<(), Denied> {
    if !path.starts_with("/api/")
        || method == "OPTIONS"
        || path.starts_with("/api/auth/")
        || matches!(
            path.trim_end_matches('/'),
            "/api/server/status" | "/api/server/certificate"
        )
    {
        return Ok(());
    }
    let Some(user) = user else {
        return Err(Denied::SignIn);
    };
    if user.role == "admin" {
        return Ok(());
    }
    let is = |m: &str| method == m;
    let viewer = (is("GET") || is("HEAD")) && VIEWER.is_match(path);
    let progress = is("POST") && (path == "/api/progress" || PLAYED.is_match(path));
    let clear_watch = is("DELETE") && WATCH.is_match(path);
    let clear_history = is("DELETE") && HISTORY.is_match(path);
    let flags = is("PUT") && FLAGS.is_match(path);
    let subtitle = is("POST") && SUBTITLE_DOWNLOAD.is_match(path);
    let skip_behavior = is("POST") && SKIP_BEHAVIOR.is_match(path);
    let collections = COLLECTIONS.is_match(path);
    if !(viewer
        || progress
        || clear_watch
        || clear_history
        || flags
        || subtitle
        || skip_behavior
        || collections)
    {
        return Err(Denied::Admin);
    }
    let conn = db::read();
    let mut item_id: Option<i64> = None;
    if let Some(c) = FILE.captures(path) {
        let file_id: i64 = c[1].parse().unwrap_or(0);
        if !can_access_file(&conn, Some(user), file_id) {
            return Err(Denied::NotFound);
        }
        return Ok(());
    }
    if let Some(c) = IMAGE.captures(path) {
        item_id = Some(
            db::one(
                &conn,
                "SELECT item_id FROM artwork WHERE id=?",
                [c[1].parse::<i64>().unwrap_or(0)],
            )
            .and_then(|r| r.i64("item_id"))
            .unwrap_or(0),
        );
    }
    if let Some(c) = ITEM.captures(path) {
        item_id = Some(
            db::one(
                &conn,
                "SELECT id FROM items WHERE CAST(id AS TEXT)=? OR public_id=?",
                [&c[1], &c[1]],
            )
            .map(|r| r.id())
            .unwrap_or(0),
        );
    }
    if let Some(c) = PERSON.captures(path) {
        let rules = db::all(
            &conn,
            "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
            [user.id],
        );
        let related = db::all(
            &conn,
            "SELECT item_id FROM item_people WHERE person_id=?",
            [c[1].parse::<i64>().unwrap_or(0)],
        );
        if !related
            .iter()
            .any(|r| can_access_item_with_rules(&conn, user, r.i64("item_id").unwrap_or(0), &rules))
        {
            item_id = Some(0);
        }
    }
    if let Some(id) = item_id {
        if !can_access_item(&conn, Some(user), id) {
            return Err(Denied::NotFound);
        }
    }
    Ok(())
}
