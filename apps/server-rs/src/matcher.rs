//! Matching engine: explicit id → TMDB search → score → decide.
//! ≥ 0.85 auto-match, 0.60–0.85 review, below that unmatched.

use std::path::Path;

use serde::Serialize;
use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::parse::{self, Parsed};
use crate::{hydrate, logger, tmdb};

const AUTO: f64 = 0.85;
const REVIEW: f64 = 0.60;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub tmdb_id: i64,
    pub tmdb_type: String,
    pub title: String,
    pub year: Option<i64>,
    pub poster_path: Option<String>,
    pub score: f64,
    pub reason: String,
    #[serde(skip)]
    pub exact_title: bool,
}

pub struct MatchResult {
    pub status: &'static str,
    pub matched_by: &'static str,
    pub best: Option<Candidate>,
    pub candidates: Vec<Candidate>,
}

/// Jaro-Winkler on normalized titles.
pub fn jaro_winkler(a: &str, b: &str) -> f64 {
    let s1: Vec<char> = parse::normalize_title(a).chars().collect();
    let s2: Vec<char> = parse::normalize_title(b).chars().collect();
    if s1.is_empty() || s2.is_empty() {
        return 0.0;
    }
    if s1 == s2 {
        return 1.0;
    }
    let window = (s1.len().max(s2.len()) / 2).saturating_sub(1);
    let (mut f1, mut f2) = (vec![false; s1.len()], vec![false; s2.len()]);
    let mut matches = 0usize;
    for i in 0..s1.len() {
        let start = i.saturating_sub(window);
        let end = (i + window + 1).min(s2.len());
        for j in start..end {
            if !f2[j] && s1[i] == s2[j] {
                f1[i] = true;
                f2[j] = true;
                matches += 1;
                break;
            }
        }
    }
    if matches == 0 {
        return 0.0;
    }
    let mut transpositions = 0usize;
    let mut j = 0;
    for i in 0..s1.len() {
        if f1[i] {
            while !f2[j] {
                j += 1;
            }
            if s1[i] != s2[j] {
                transpositions += 1;
            }
            j += 1;
        }
    }
    let m = matches as f64;
    let jaro = (m / s1.len() as f64 + m / s2.len() as f64 + (m - transpositions as f64 / 2.0) / m) / 3.0;
    let prefix = s1.iter().zip(s2.iter()).take(4).take_while(|(a, b)| a == b).count() as f64;
    jaro + prefix * 0.1 * (1.0 - jaro)
}

fn score(title: &str, year: Option<i64>, kind: &str, c: &Value) -> Candidate {
    let candidate_title = tmdb::title_of(c);
    let original = c["original_title"].as_str().or_else(|| c["original_name"].as_str()).map(String::from).unwrap_or_else(|| candidate_title.clone());
    let candidate_year = tmdb::year_of(c);
    let mut reasons = Vec::new();
    let sim = jaro_winkler(title, &candidate_title).max(jaro_winkler(title, &original) * 0.95);
    let mut score = sim * 0.5;
    reasons.push(format!("title {sim:.2}"));
    match (year, candidate_year) {
        (Some(y), Some(cy)) => {
            let delta = (y - cy).abs();
            if delta == 0 {
                score += 0.2;
                reasons.push("year exact".into());
            } else if delta == 1 {
                score += 0.1;
                reasons.push(format!("year ±1 ({cy})"));
            } else {
                reasons.push(format!("year off by {delta} ({cy})"));
            }
        }
        _ => {
            score += 0.06;
            reasons.push("year unknown".into());
        }
    }
    let pop = ((1.0 + c["popularity"].as_f64().unwrap_or(0.0)).log10() / 3.0).min(1.0);
    score += pop * 0.1;
    Candidate {
        tmdb_id: c["id"].as_i64().unwrap_or(0),
        tmdb_type: kind.into(),
        title: candidate_title,
        year: candidate_year,
        poster_path: c["poster_path"].as_str().map(String::from),
        score: ((score * 10000.0).round() / 10000.0).min(1.0),
        reason: reasons.join(", ") + if pop > 0.3 { ", popular" } else { "" },
        exact_title: sim == 1.0,
    }
}

/// Add the runtime component when the file is within 5% of the candidate.
async fn refine_with_runtime(mut candidates: Vec<Candidate>, minutes: f64, lang: Option<&str>) -> Vec<Candidate> {
    for c in candidates.iter_mut() {
        let Ok(full) = tmdb::detail(&c.tmdb_type, c.tmdb_id, lang).await else { continue };
        let Some(runtime) = full["runtime"].as_f64().filter(|r| *r > 0.0) else { continue };
        if (runtime - minutes).abs() / runtime <= 0.05 {
            c.score = (c.score + 0.15).min(1.0);
            c.reason = format!("{}, runtime {runtime}m ≈ file {}m", c.reason, minutes.round());
        } else {
            c.reason = format!("{}, runtime {runtime}m vs file {}m", c.reason, minutes.round());
        }
    }
    candidates.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    candidates
}

pub async fn run(title: &str, year: Option<i64>, kind: &str, runtime_minutes: Option<f64>, lang: Option<&str>, explicit_id: Option<i64>) -> anyhow::Result<MatchResult> {
    if let Some(id) = explicit_id {
        if let Ok(full) = tmdb::detail(kind, id, lang).await {
            let best = Candidate {
                tmdb_id: full["id"].as_i64().unwrap_or(id),
                tmdb_type: kind.into(),
                title: tmdb::title_of(&full),
                year: tmdb::year_of(&full),
                poster_path: full["poster_path"].as_str().map(String::from),
                score: 1.0,
                reason: "explicit tmdb tag".into(),
                exact_title: true,
            };
            return Ok(MatchResult { status: "matched", matched_by: "id-tag", best: Some(best), candidates: vec![] });
        }
    }
    let results = tmdb::search(kind, title, year, lang).await?;
    let mut candidates: Vec<Candidate> = results.iter().map(|c| score(title, year, kind, c)).collect();
    candidates.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    candidates.truncate(5);
    if kind == "movie" {
        if let Some(m) = runtime_minutes.filter(|m| *m > 0.0) {
            candidates = refine_with_runtime(candidates, m, lang).await;
        }
    }
    candidates.truncate(3);
    let best = candidates.first().cloned();
    match best {
        Some(b) if b.score >= AUTO => Ok(MatchResult { status: "matched", matched_by: "search", best: Some(b), candidates: vec![] }),
        Some(b) if b.exact_title => {
            let agrees = year.is_none() || b.year.is_some_and(|y| (year.unwrap() - y).abs() <= 2);
            if agrees {
                let mut b = b;
                b.score = b.score.max(AUTO);
                b.reason = format!("{}, exact title", b.reason);
                Ok(MatchResult { status: "matched", matched_by: "search", best: Some(b), candidates: vec![] })
            } else {
                Ok(MatchResult { status: "review", matched_by: "search", best: None, candidates })
            }
        }
        Some(b) if b.score >= REVIEW => Ok(MatchResult { status: "review", matched_by: "search", best: None, candidates }),
        _ => Ok(MatchResult { status: "unmatched", matched_by: "search", best: None, candidates }),
    }
}

fn store_candidates(item_id: i64, candidates: &[Candidate]) {
    let conn = db::conn();
    db::exec(&conn, "DELETE FROM match_candidates WHERE item_id=?", [item_id]);
    for (i, c) in candidates.iter().enumerate() {
        db::exec(
            &conn,
            "INSERT INTO match_candidates (item_id, tmdb_id, tmdb_type, title, year, poster_path, score, reason, position) VALUES (?,?,?,?,?,?,?,?,?)",
            rusqlite::params![item_id, c.tmdb_id, c.tmdb_type, c.title, c.year, c.poster_path, c.score, c.reason, i as i64],
        );
    }
}

static MATCHING: once_cell::sync::Lazy<parking_lot::Mutex<std::collections::HashSet<i64>>> = once_cell::sync::Lazy::new(Default::default);

/// Match one movie or series item from the scanner and persist the decision.
pub async fn match_item(item_id: i64, kind: &str, parsed: &Parsed, path: &Path, nfo_id: Option<i64>) {
    if !MATCHING.lock().insert(item_id) {
        return;
    }
    match_once(item_id, kind, parsed, path, nfo_id).await;
    MATCHING.lock().remove(&item_id);
}

async fn match_once(item_id: i64, kind: &str, parsed: &Parsed, path: &Path, nfo_id: Option<i64>) {
    let (language, runtime) = {
        let conn = db::conn();
        let Some(item) = db::one(&conn, "SELECT locked FROM items WHERE id=?", [item_id]) else { return };
        if item.truthy("locked") {
            return;
        }
        let language = db::one(&conn, "SELECT l.language FROM items i JOIN libraries l ON l.id = i.library_id WHERE i.id = ?", [item_id]).and_then(|r| r.str("language"));
        let runtime = if kind == "movie" {
            db::one(&conn, "SELECT duration FROM media_files WHERE item_id=? AND duration IS NOT NULL ORDER BY id LIMIT 1", [item_id]).and_then(|r| r.f64("duration")).map(|d| (d / 60.0).round())
        } else {
            None
        };
        (language, runtime)
    };
    let tmdb_kind = if kind == "series" { "tv" } else { "movie" };
    let explicit = parsed.explicit_id.or(nfo_id).or_else(|| parse::extract_explicit_id(&path.to_string_lossy()));
    let result = run(&parsed.title, parsed.year, tmdb_kind, runtime, language.as_deref(), explicit).await;
    let result = match result {
        Ok(r) => r,
        Err(e) => {
            let conn = db::conn();
            db::exec(&conn, "UPDATE items SET match_status='unmatched', reason=? WHERE id=?", (format!("TMDB unavailable: {e}"), item_id));
            logger::write("warn", "matcher", "match failed", Some(json!({ "itemId": item_id, "message": e.to_string() })));
            return;
        }
    };
    match (result.status, &result.best) {
        ("matched", Some(best)) => {
            {
                let conn = db::conn();
                db::exec(
                    &conn,
                    "UPDATE items SET match_status='matched', tmdb_type=?, tmdb_id=?, score=?, matched_by=?, reason=?, refreshed_at=? WHERE id=?",
                    rusqlite::params![best.tmdb_type, best.tmdb_id, best.score, result.matched_by, best.reason, logger::now_iso(), item_id],
                );
            }
            store_candidates(item_id, &[]);
            let art_dir = if kind == "series" { crate::scan::series_dir(path) } else { path.parent().unwrap_or(path).to_path_buf() };
            let (tmdb_type, tmdb_id) = (best.tmdb_type.clone(), best.tmdb_id);
            tokio::spawn(async move {
                if let Err(e) = hydrate::item(item_id, &tmdb_type, tmdb_id).await {
                    logger::write("warn", "tmdb", "hydrating metadata failed", Some(json!({ "itemId": item_id, "message": e.to_string() })));
                }
                crate::scan::attach_local_artwork(item_id, &art_dir, None);
            });
        }
        ("review", _) => {
            let top = result.candidates.first();
            let conn = db::conn();
            db::exec(
                &conn,
                "UPDATE items SET match_status='review', score=?, matched_by=?, reason=?, tmdb_type=NULL, tmdb_id=NULL WHERE id=?",
                rusqlite::params![top.map(|c| c.score), result.matched_by, top.map(|c| format!("candidate: {}", c.reason)).unwrap_or_else(|| "ambiguous candidates".into()), item_id],
            );
            drop(conn);
            store_candidates(item_id, &result.candidates);
        }
        _ => {
            let reason = match result.candidates.first() {
                Some(c) => format!("below review threshold ({:.2})", c.score),
                None => "no search results".into(),
            };
            let conn = db::conn();
            db::exec(&conn, "UPDATE items SET match_status='unmatched', score=NULL, tmdb_type=NULL, tmdb_id=NULL, reason=? WHERE id=?", (reason, item_id));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jaro_winkler_basics() {
        assert_eq!(jaro_winkler("The Matrix", "Matrix"), 1.0);
        assert!(jaro_winkler("Interstellar", "Interstelar") > 0.95);
        assert!(jaro_winkler("Alien", "Heat") < 0.6);
    }
}
