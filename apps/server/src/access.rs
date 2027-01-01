//! Per-user visibility (library / folder / item rules plus age limits) and the
//! global guard that decides which API calls a viewer may make.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use parking_lot::Mutex;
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
    file.strip_prefix(root)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// The parts of a title the rules look at.
struct Node {
    id: i64,
    parent_id: Option<i64>,
    library_id: Option<i64>,
    public_id: Option<String>,
    container: bool,
    age: Option<i64>,
}

impl Node {
    fn from_row(row: &Row) -> Self {
        Node {
            id: row.id(),
            parent_id: row.i64("parent_id"),
            library_id: row.i64("library_id"),
            public_id: row.str("public_id"),
            container: matches!(row.str("kind").as_deref(), Some("series" | "season")),
            age: certification_age(row.str("certification").as_deref()),
        }
    }
}

struct File {
    library_id: Option<i64>,
    path: String,
}

impl File {
    fn from_row(row: &Row) -> Self {
        File {
            library_id: row.i64("library_id"),
            path: row.str("path").unwrap_or_default(),
        }
    }
}

const NODE_SQL: &str = "SELECT i.id,i.parent_id,i.library_id,i.public_id,i.kind,m.certification FROM items i LEFT JOIN item_metadata m ON m.item_id=i.id";

/// Where the rules read the library from: SQLite for a single check, memory
/// when every title is checked at once. Both run the same rules.
trait Library {
    fn node(&self, id: i64) -> Option<Arc<Node>>;
    fn files(&self, item_id: i64) -> Vec<Arc<File>>;
    fn children(&self, id: i64) -> Vec<i64>;
}

impl Library for Connection {
    fn node(&self, id: i64) -> Option<Arc<Node>> {
        db::one(self, &format!("{NODE_SQL} WHERE i.id=?"), [id])
            .map(|row| Arc::new(Node::from_row(&row)))
    }

    fn files(&self, item_id: i64) -> Vec<Arc<File>> {
        db::all(
            self,
            "SELECT library_id,path FROM media_files WHERE item_id=?",
            [item_id],
        )
        .iter()
        .map(|row| Arc::new(File::from_row(row)))
        .collect()
    }

    fn children(&self, id: i64) -> Vec<i64> {
        db::all(self, "SELECT id FROM items WHERE parent_id=?", [id])
            .iter()
            .map(|row| row.id())
            .collect()
    }
}

/// The whole library in memory, loaded with two queries.
#[derive(Default)]
struct Snapshot {
    nodes: HashMap<i64, Arc<Node>>,
    children: HashMap<i64, Vec<i64>>,
    files: HashMap<i64, Vec<Arc<File>>>,
    /// `(file id, item id, file)`
    all_files: Vec<(i64, i64, Arc<File>)>,
}

impl Snapshot {
    fn load(conn: &Connection) -> Self {
        let mut out = Snapshot::default();
        for row in db::all(conn, NODE_SQL, []) {
            let node = Node::from_row(&row);
            if let Some(parent) = node.parent_id {
                out.children.entry(parent).or_default().push(node.id);
            }
            out.nodes.insert(node.id, Arc::new(node));
        }
        for row in db::all(
            conn,
            "SELECT id,item_id,library_id,path FROM media_files",
            [],
        ) {
            let (item, file) = (
                row.i64("item_id").unwrap_or(0),
                Arc::new(File::from_row(&row)),
            );
            out.files.entry(item).or_default().push(file.clone());
            out.all_files.push((row.id(), item, file));
        }
        out
    }
}

impl Library for Snapshot {
    fn node(&self, id: i64) -> Option<Arc<Node>> {
        self.nodes.get(&id).cloned()
    }

    fn files(&self, item_id: i64) -> Vec<Arc<File>> {
        self.files.get(&item_id).cloned().unwrap_or_default()
    }

    fn children(&self, id: i64) -> Vec<i64> {
        self.children.get(&id).cloned().unwrap_or_default()
    }
}

enum Scope {
    Library(Option<i64>),
    Item(String),
    Folder(String),
}

struct Rule {
    scope: Scope,
    allowed: bool,
}

impl Rule {
    fn load(conn: &Connection, user: &User) -> Vec<Rule> {
        db::all(
            conn,
            "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
            [user.id],
        )
        .iter()
        .map(|row| {
            let target = row.str("target").unwrap_or_default();
            Rule {
                scope: match row.str("scope").as_deref() {
                    // Only the exact text of an id names a library.
                    Some("library") => Scope::Library(
                        target
                            .parse::<i64>()
                            .ok()
                            .filter(|id| id.to_string() == target),
                    ),
                    Some("item") => Scope::Item(target),
                    _ => Scope::Folder(target),
                },
                allowed: row.truthy("allowed"),
            }
        })
        .collect()
    }

    fn names_item(target: &str, chain: &[Arc<Node>]) -> bool {
        chain
            .iter()
            .any(|n| n.public_id.as_deref() == Some(target) || n.id.to_string() == target)
    }

    fn matches_item(&self, chain: &[Arc<Node>], files: &[Arc<File>]) -> bool {
        match &self.scope {
            Scope::Library(id) => id.is_some() && chain[0].library_id == *id,
            Scope::Item(target) => Self::names_item(target, chain),
            Scope::Folder(target) => files.iter().any(|f| folder_matches(&f.path, target)),
        }
    }

    fn matches_file(&self, chain: &[Arc<Node>], file: &File) -> bool {
        match &self.scope {
            Scope::Library(id) => id.is_some() && file.library_id == *id,
            Scope::Item(target) => Self::names_item(target, chain),
            Scope::Folder(target) => folder_matches(&file.path, target),
        }
    }
}

/// A title and its ancestors, or `None` when the chain is broken or too deep.
fn lineage(library: &impl Library, item_id: i64) -> Option<Vec<Arc<Node>>> {
    let mut chain: Vec<Arc<Node>> = Vec::new();
    let mut id = Some(item_id);
    for _ in 0..20 {
        let Some(current) = id else { break };
        let node = library.node(current)?;
        id = node.parent_id;
        chain.push(node);
    }
    (id.is_none() && !chain.is_empty()).then_some(chain)
}

fn item_allowed(library: &impl Library, user: &User, item_id: i64, rules: &[Rule]) -> bool {
    let Some(chain) = lineage(library, item_id) else {
        return false;
    };
    let mut unrated_blocked = false;
    if let Some(max) = user.max_age {
        let oldest = chain.iter().filter_map(|n| n.age).max();
        unrated_blocked = oldest.is_none() && user.block_unrated;
        if oldest.is_some_and(|age| age > max) {
            return false;
        }
    }
    let files: Vec<Arc<File>> = chain.iter().flat_map(|n| library.files(n.id)).collect();
    let matching: Vec<&Rule> = rules
        .iter()
        .filter(|r| r.matches_item(&chain, &files))
        .collect();
    if matching.iter().any(|r| !r.allowed) {
        return false;
    }
    let container = chain[0].container;
    if unrated_blocked && !container {
        return false;
    }
    if !unrated_blocked && !matching.is_empty() {
        return true;
    }
    container
        && library
            .children(item_id)
            .into_iter()
            .any(|child| item_allowed(library, user, child, rules))
}

/// A folder grant must not expose another version of a title from an unshared folder.
fn file_allowed(library: &impl Library, file: &File, item_id: i64, rules: &[Rule]) -> bool {
    lineage(library, item_id).is_some_and(|chain| {
        rules
            .iter()
            .any(|r| r.allowed && r.matches_file(&chain, file))
    })
}

/// Everything one viewer may see, worked out once per library or rule change.
struct Visible {
    versions: db::Versions,
    items: HashSet<i64>,
    files: HashSet<i64>,
    artwork: HashSet<i64>,
}

static VISIBLE: Lazy<Mutex<HashMap<i64, Arc<Visible>>>> = Lazy::new(Default::default);

/// The viewer's current sets, when an earlier list request already built them.
fn visible_now(user: &User) -> Option<Arc<Visible>> {
    let visible = VISIBLE.lock().get(&user.id).cloned()?;
    db::same(
        &visible.versions,
        &db::versions(),
        &[db::Area::Accounts, db::Area::Library],
    )
    .then_some(visible)
}

/// Build the sets in the background, at most once a second, so a page of
/// images or a video stream stops checking the rules one file at a time.
fn prepare_visible(user: &User) {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let Ok(runtime) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let mut last = LAST.lock();
    if !db::is_open() || last.is_some_and(|at| at.elapsed() < Duration::from_secs(1)) {
        return;
    }
    *last = Some(Instant::now());
    let user = user.clone();
    runtime.spawn_blocking(move || visible(&db::read(), &user));
}

fn visible(conn: &Connection, user: &User) -> Arc<Visible> {
    // One build at a time: later requests usually find the finished sets.
    static BUILD: Mutex<()> = Mutex::new(());
    let _build = BUILD.lock();
    if let Some(visible) = visible_now(user) {
        return visible;
    }
    let versions = db::versions();
    // The caller's copy of the account may predate `versions`.
    let current = db::is_open()
        .then(|| crate::accounts::get(user.id))
        .flatten();
    let user = current.as_ref().unwrap_or(user);
    let (library, rules) = (Snapshot::load(conn), Rule::load(conn, user));
    let items: HashSet<i64> = library
        .nodes
        .keys()
        .copied()
        .filter(|id| item_allowed(&library, user, *id, &rules))
        .collect();
    let files = library
        .all_files
        .iter()
        .filter(|(_, item, file)| {
            items.contains(item) && file_allowed(&library, file, *item, &rules)
        })
        .map(|(id, _, _)| *id)
        .collect();
    let artwork = db::all(conn, "SELECT id,item_id FROM artwork", [])
        .iter()
        .filter(|row| items.contains(&row.i64("item_id").unwrap_or(0)))
        .map(|row| row.id())
        .collect();
    let visible = Arc::new(Visible {
        versions,
        items,
        files,
        artwork,
    });
    // Tests use private databases, which the change counters do not cover.
    if db::is_open() {
        VISIBLE.lock().insert(user.id, visible.clone());
    }
    visible
}

pub fn can_access_item(conn: &Connection, user: Option<&User>, item_id: i64) -> bool {
    let Some(user) = user else { return false };
    if user.disabled {
        return false;
    }
    if user.role == "admin" {
        return true;
    }
    match visible_now(user) {
        Some(visible) => visible.items.contains(&item_id),
        None => item_allowed(conn, user, item_id, &Rule::load(conn, user)),
    }
}

/// Filter a batch of item IDs while loading `access_rules` only once per user.
pub fn filter_accessible_items(conn: &Connection, user: Option<&User>, rows: Vec<Row>) -> Vec<Row> {
    let Some(user) = user else { return Vec::new() };
    if user.disabled {
        return Vec::new();
    }
    if user.role == "admin" {
        return rows;
    }
    if let Some(visible) = visible_now(user) {
        return rows
            .into_iter()
            .filter(|r| visible.items.contains(&r.id()))
            .collect();
    }
    let rules = Rule::load(conn, user);
    rows.into_iter()
        .filter(|r| item_allowed(conn, user, r.id(), &rules))
        .collect()
}

pub fn can_access_file(conn: &Connection, user: Option<&User>, file_id: i64) -> bool {
    let Some(user) = user.filter(|u| !u.disabled) else {
        return false;
    };
    if user.role != "admin"
        && let Some(visible) = visible_now(user)
    {
        return visible.files.contains(&file_id);
    }
    let Some(row) = db::one(
        conn,
        "SELECT item_id,library_id,path FROM media_files WHERE id=?",
        [file_id],
    ) else {
        return false;
    };
    if user.role == "admin" {
        return true;
    }
    let item_id = row.i64("item_id").unwrap_or(0);
    let rules = Rule::load(conn, user);
    item_allowed(conn, user, item_id, &rules)
        && file_allowed(conn, &File::from_row(&row), item_id, &rules)
}

/// SQL predicate restricting `column` to titles the user may see.
pub fn access_sql(conn: &Connection, user: Option<&User>, column: &str) -> String {
    match user {
        None => "0=1".into(),
        Some(u) if u.disabled => "0=1".into(),
        Some(u) if u.role == "admin" => "1=1".into(),
        Some(u) => {
            let visible = visible(conn, u);
            if visible.items.is_empty() {
                return "0=1".into();
            }
            let mut ids: Vec<i64> = visible.items.iter().copied().collect();
            ids.sort_unstable();
            let ids: Vec<String> = ids.iter().map(i64::to_string).collect();
            format!("{column} IN ({})", ids.join(","))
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
static COLLECTIONS_DETAIL: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/collections/-?\d+$").unwrap());
static COLLECTIONS_CUSTOM: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/collections/\d+$").unwrap());
static COLLECTIONS_ITEMS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/collections/\d+/items$").unwrap());
static COLLECTIONS_ITEM: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^/api/collections/\d+/items/\d+$").unwrap());

pub enum Denied {
    SignIn,
    Admin,
    NotFound,
}

fn is_collection_viewer_route(method: &str, path: &str) -> bool {
    match method {
        "GET" | "HEAD" => path == "/api/collections" || COLLECTIONS_DETAIL.is_match(path),
        "POST" => path == "/api/collections" || COLLECTIONS_ITEMS.is_match(path),
        "DELETE" => COLLECTIONS_CUSTOM.is_match(path) || COLLECTIONS_ITEM.is_match(path),
        _ => false,
    }
}

/// Whether [`guard`] can answer from memory, without waiting on SQLite.
pub fn guard_is_instant(path: &str, user: Option<&User>) -> bool {
    user.is_none_or(|user| {
        user.disabled
            || user.role == "admin"
            || ((FILE.is_match(path) || IMAGE.is_match(path)) && visible_now(user).is_some())
    })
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
    if user.disabled {
        return Err(Denied::SignIn);
    }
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
    let collections = is_collection_viewer_route(method, path);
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
    if let Some(c) = FILE.captures(path)
        && let Some(visible) = visible_now(user)
    {
        return if visible.files.contains(&c[1].parse().unwrap_or(0)) {
            Ok(())
        } else {
            Err(Denied::NotFound)
        };
    }
    if FILE.is_match(path) || IMAGE.is_match(path) {
        prepare_visible(user);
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
        let artwork = c[1].parse::<i64>().unwrap_or(0);
        if let Some(visible) = visible_now(user) {
            return if visible.artwork.contains(&artwork) {
                Ok(())
            } else {
                Err(Denied::NotFound)
            };
        }
        item_id = Some(
            db::one(&conn, "SELECT item_id FROM artwork WHERE id=?", [artwork])
                .and_then(|r| r.i64("item_id"))
                .unwrap_or(0),
        );
    }
    if let Some(c) = ITEM.captures(path) {
        // The same lookup the handlers use, so both mean the same title.
        item_id = Some(match c[1].parse::<i64>() {
            Ok(id) => id,
            Err(_) => db::one(&conn, "SELECT id FROM items WHERE public_id=?", [&c[1]])
                .map(|r| r.id())
                .unwrap_or(0),
        });
    }
    if let Some(c) = PERSON.captures(path) {
        let related = db::all(
            &conn,
            "SELECT item_id FROM item_people WHERE person_id=?",
            [c[1].parse::<i64>().unwrap_or(0)],
        );
        if !related
            .iter()
            .any(|r| can_access_item(&conn, Some(user), r.i64("item_id").unwrap_or(0)))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn test_user(id: i64, role: &str, disabled: bool) -> User {
        User {
            id,
            username: format!("u{id}"),
            role: role.into(),
            disabled,
            max_age: None,
            block_unrated: false,
            avatar: None,
        }
    }

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE items (id INTEGER PRIMARY KEY, parent_id INTEGER, library_id INTEGER, public_id TEXT, kind TEXT);
             CREATE TABLE item_metadata (item_id INTEGER PRIMARY KEY, certification TEXT);
             CREATE TABLE media_files (id INTEGER PRIMARY KEY, item_id INTEGER, library_id INTEGER, path TEXT);
             CREATE TABLE artwork (id INTEGER PRIMARY KEY, item_id INTEGER);
             CREATE TABLE access_rules (user_id INTEGER, scope TEXT, target TEXT, allowed INTEGER);
             INSERT INTO items VALUES (1, NULL, 10, 'pub-1', 'movie');
             INSERT INTO items VALUES (2, NULL, 20, 'pub-2', 'movie');
             INSERT INTO access_rules VALUES (2, 'library', '10', 1);",
        )
        .unwrap();
        conn
    }

    #[test]
    fn access_helpers_agree_across_identities_including_disabled_admin() {
        let conn = setup_db();
        let rows = db::all(&conn, "SELECT id FROM items ORDER BY id", []);
        let viewer = test_user(2, "user", false);
        let disabled_viewer = test_user(2, "user", true);
        let admin = test_user(1, "admin", false);
        let disabled_admin = test_user(1, "admin", true);

        // Signed-out fails closed everywhere.
        assert!(!can_access_item(&conn, None, 1));
        assert!(filter_accessible_items(&conn, None, rows.clone()).is_empty());
        assert_eq!(access_sql(&conn, None, "i.id"), "0=1");
        assert!(matches!(
            guard("GET", "/api/home", None),
            Err(Denied::SignIn)
        ));

        // Disabled admin fails closed everywhere (including access_sql and guard).
        assert!(!can_access_item(&conn, Some(&disabled_admin), 1));
        assert!(filter_accessible_items(&conn, Some(&disabled_admin), rows.clone()).is_empty());
        assert_eq!(access_sql(&conn, Some(&disabled_admin), "i.id"), "0=1");
        assert!(matches!(
            guard("GET", "/api/home", Some(&disabled_admin)),
            Err(Denied::SignIn)
        ));

        // Disabled viewer fails closed.
        assert!(!can_access_item(&conn, Some(&disabled_viewer), 1));
        assert!(filter_accessible_items(&conn, Some(&disabled_viewer), rows.clone()).is_empty());
        assert_eq!(access_sql(&conn, Some(&disabled_viewer), "i.id"), "0=1");

        // Restricted viewer sees only library 10 (item 1).
        assert!(can_access_item(&conn, Some(&viewer), 1));
        assert!(!can_access_item(&conn, Some(&viewer), 2));
        let filtered = filter_accessible_items(&conn, Some(&viewer), rows.clone());
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id(), 1);
        assert_eq!(access_sql(&conn, Some(&viewer), "i.id"), "i.id IN (1)");

        // Active admin sees everything.
        assert!(can_access_item(&conn, Some(&admin), 2));
        assert_eq!(filter_accessible_items(&conn, Some(&admin), rows).len(), 2);
        assert_eq!(access_sql(&conn, Some(&admin), "i.id"), "1=1");
    }

    #[test]
    fn collection_route_guard_allows_add_and_blocks_wrong_methods() {
        assert!(is_collection_viewer_route("GET", "/api/collections"));
        assert!(is_collection_viewer_route("GET", "/api/collections/-42"));
        assert!(is_collection_viewer_route("POST", "/api/collections"));
        assert!(is_collection_viewer_route(
            "POST",
            "/api/collections/7/items"
        ));
        assert!(is_collection_viewer_route("DELETE", "/api/collections/7"));
        assert!(is_collection_viewer_route(
            "DELETE",
            "/api/collections/7/items/9"
        ));

        assert!(!is_collection_viewer_route(
            "POST",
            "/api/collections/-42/items"
        ));
        assert!(!is_collection_viewer_route(
            "DELETE",
            "/api/collections/-42"
        ));
        assert!(!is_collection_viewer_route("DELETE", "/api/collections"));
        assert!(!is_collection_viewer_route(
            "PUT",
            "/api/collections/7/items"
        ));
    }

    #[test]
    fn checking_everything_at_once_matches_checking_one_title() {
        let conn = setup_db();
        conn.execute_batch(
            "INSERT INTO items VALUES
               (3, NULL, 10, 'show', 'series'), (4, 3, 10, NULL, 'season'),
               (5, 4, 10, NULL, 'episode'), (6, 4, 10, NULL, 'episode'),
               (7, NULL, 30, 'pub-7', 'movie'), (8, NULL, 30, 'pub-8', 'movie'),
               (9, 99, 10, NULL, 'episode'), (10, NULL, 10, 'hidden', 'movie');
             INSERT INTO item_metadata VALUES (1, 'R'), (3, 'TV-Y'), (7, 'PG'), (8, 'A');
             INSERT INTO media_files VALUES
               (1, 1, 10, '/m/one.mkv'), (5, 5, 10, '/tv/a/5.mkv'), (6, 6, 10, '/tv/b/6.mkv'),
               (7, 7, 30, '/kids/7.mkv'), (70, 7, 30, '/kidsx/7.mkv'), (8, 8, 30, '/kids/8.mkv'),
               (9, 9, 10, '/tv/a/9.mkv'), (10, 10, 10, '/m/hidden.mkv');
             INSERT INTO access_rules VALUES
               (2, 'item', 'hidden', 0), (2, 'folder', '/tv/b', 0), (2, 'folder', '/kids/', 1),
               (3, 'item', 'show', 1), (4, 'folder', '/kids', 1);",
        )
        .unwrap();
        let mut seen = HashSet::new();
        for id in 2..=5 {
            for (max_age, block_unrated) in [(None, false), (Some(13), false), (Some(13), true)] {
                let mut user = test_user(id, "user", false);
                (user.max_age, user.block_unrated) = (max_age, block_unrated);
                let all = visible(&conn, &user);
                for item in 1..=10 {
                    let one = can_access_item(&conn, Some(&user), item);
                    assert_eq!(all.items.contains(&item), one, "user {id} item {item}");
                    seen.insert(one);
                }
                for file in [1, 5, 6, 7, 70, 8, 9, 10] {
                    let one = can_access_file(&conn, Some(&user), file);
                    assert_eq!(all.files.contains(&file), one, "user {id} file {file}");
                }
            }
        }
        assert_eq!(seen.len(), 2);
    }
}
