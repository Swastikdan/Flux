//! Personal state: marks (watchlist, favorite, hidden), ratings,
//! collections and watch history.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::{params, OptionalExtension};

use crate::media;

use super::{now, Catalog, TitleKey};

/// A personal on/off mark on a title.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Watchlist,
    Favorite,
    Hidden,
}

impl Mark {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Watchlist => "watchlist",
            Self::Favorite => "favorite",
            Self::Hidden => "hidden",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub titles: Vec<TitleKey>,
}

#[derive(Clone, Debug)]
pub struct HistoryEntry {
    pub id: i64,
    pub path: PathBuf,
    pub title: String,
    /// Episode label (`S1 E1 Pilot`); part of the stored history record.
    #[allow(dead_code)]
    pub label: String,
    pub watched_at: i64,
}

/// Personal state loaded in one go for rendering.
#[derive(Clone, Debug, Default)]
pub struct Personal {
    pub marks: HashSet<(String, &'static str)>,
    pub ratings: std::collections::HashMap<String, u8>,
    pub collections: Vec<Collection>,
    pub history: Vec<HistoryEntry>,
}

impl Personal {
    pub fn has(&self, key: &TitleKey, mark: Mark) -> bool {
        self.marks.contains(&(key.encode(), mark.as_str()))
    }
    pub fn rating(&self, key: &TitleKey) -> u8 {
        self.ratings.get(&key.encode()).copied().unwrap_or(0)
    }
    pub fn marked(&self, mark: Mark) -> Vec<TitleKey> {
        self.marks
            .iter()
            .filter(|(_, m)| *m == mark.as_str())
            .filter_map(|(k, _)| TitleKey::decode(k))
            .collect()
    }
}

impl Catalog {
    pub fn toggle_mark(&self, key: &TitleKey, mark: Mark) {
        let db = self.db.lock();
        let removed = db
            .execute(
                "DELETE FROM marks WHERE title_key = ?1 AND kind = ?2",
                params![key.encode(), mark.as_str()],
            )
            .unwrap_or(0);
        if removed == 0 {
            let _ = db.execute(
                "INSERT INTO marks(title_key, kind, created_at) VALUES (?1, ?2, ?3)",
                params![key.encode(), mark.as_str(), now()],
            );
        }
        drop(db);
    }

    /// 1–5 stars; setting the current rating again clears it.
    pub fn set_rating(&self, key: &TitleKey, rating: u8) {
        let db = self.db.lock();
        let current: Option<i64> = db
            .query_row(
                "SELECT rating FROM ratings WHERE title_key = ?1",
                params![key.encode()],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if current == Some(rating as i64) || rating == 0 {
            let _ = db.execute(
                "DELETE FROM ratings WHERE title_key = ?1",
                params![key.encode()],
            );
        } else {
            let _ = db.execute(
                "INSERT INTO ratings(title_key, rating) VALUES (?1, ?2) ON CONFLICT(title_key) DO UPDATE SET rating = excluded.rating",
                params![key.encode(), rating as i64],
            );
        }
        drop(db);
    }

    pub fn create_collection(&self, name: &str) -> Option<i64> {
        let name = name.trim();
        if name.is_empty() {
            return None;
        }
        let db = self.db.lock();
        db.execute(
            "INSERT INTO collections(name, created_at) VALUES (?1, ?2)",
            params![name, now()],
        )
        .ok()?;
        Some(db.last_insert_rowid())
    }

    pub fn delete_collection(&self, id: i64) {
        let _ = self
            .db
            .lock()
            .execute("DELETE FROM collections WHERE id = ?1", params![id]);
    }

    pub fn toggle_in_collection(&self, id: i64, key: &TitleKey) {
        let db = self.db.lock();
        let removed = db
            .execute(
                "DELETE FROM collection_items WHERE collection_id = ?1 AND title_key = ?2",
                params![id, key.encode()],
            )
            .unwrap_or(0);
        if removed == 0 {
            let _ = db.execute(
                "INSERT INTO collection_items(collection_id, title_key, added_at) VALUES (?1, ?2, ?3)",
                params![id, key.encode(), now()],
            );
        }
    }

    pub(super) fn add_history(&self, path: &Path) {
        let identity = media::identify(path);
        let label = identity.subtitle().unwrap_or_default();
        let _ = self.db.lock().execute(
            "INSERT INTO history(path, title, label, watched_at) VALUES (?1, ?2, ?3, ?4)",
            params![path.display().to_string(), identity.title, label, now()],
        );
    }

    pub fn remove_history(&self, id: i64) {
        let _ = self
            .db
            .lock()
            .execute("DELETE FROM history WHERE id = ?1", params![id]);
    }

    pub fn personal(&self) -> Personal {
        let db = self.db.lock();
        let mut personal = Personal::default();
        if let Ok(mut stmt) = db.prepare("SELECT title_key, kind FROM marks") {
            if let Ok(rows) =
                stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            {
                for (key, kind) in rows.flatten() {
                    let kind = match kind.as_str() {
                        "watchlist" => "watchlist",
                        "favorite" => "favorite",
                        _ => "hidden",
                    };
                    personal.marks.insert((key, kind));
                }
            }
        }
        if let Ok(mut stmt) = db.prepare("SELECT title_key, rating FROM ratings") {
            if let Ok(rows) =
                stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
            {
                personal.ratings = rows.flatten().map(|(k, v)| (k, v as u8)).collect();
            }
        }
        if let Ok(mut stmt) =
            db.prepare("SELECT id, name FROM collections ORDER BY name COLLATE NOCASE")
        {
            if let Ok(rows) =
                stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            {
                personal.collections = rows
                    .flatten()
                    .map(|(id, name)| Collection {
                        id,
                        name,
                        titles: Vec::new(),
                    })
                    .collect();
            }
        }
        for collection in &mut personal.collections {
            if let Ok(mut stmt) = db.prepare(
                "SELECT title_key FROM collection_items WHERE collection_id = ?1 ORDER BY added_at",
            ) {
                if let Ok(rows) = stmt.query_map(params![collection.id], |r| r.get::<_, String>(0))
                {
                    collection.titles = rows
                        .flatten()
                        .filter_map(|k| TitleKey::decode(&k))
                        .collect();
                }
            }
        }
        if let Ok(mut stmt) = db.prepare("SELECT id, path, title, label, watched_at FROM history ORDER BY watched_at DESC, id DESC LIMIT 500") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok(HistoryEntry {
                    id: r.get(0)?,
                    path: PathBuf::from(r.get::<_, String>(1)?),
                    title: r.get(2)?,
                    label: r.get(3)?,
                    watched_at: r.get(4)?,
                })
            }) {
                personal.history = rows.flatten().collect();
            }
        }
        personal
    }
}
