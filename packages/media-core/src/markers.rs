use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const AUTO_SKIP_THRESHOLD: u32 = 3;
pub const MAX_SKIP_SCORE: u32 = 4;
pub const AUTO_SKIP_COUNTDOWN_SECONDS: u64 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SkipBehaviorAction {
    Skip,
    Watch,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipBehaviorState {
    pub skip_count: u32,
    pub watch_count: u32,
    pub auto_skip: bool,
}

impl SkipBehaviorState {
    pub fn from_counts(skip_count: u32, watch_count: u32) -> Self {
        let skip_count = skip_count.min(MAX_SKIP_SCORE);
        Self {
            skip_count,
            watch_count,
            auto_skip: skip_count >= AUTO_SKIP_THRESHOLD,
        }
    }
}

pub fn apply_skip_behavior(
    current: SkipBehaviorState,
    action: SkipBehaviorAction,
) -> SkipBehaviorState {
    let skip_count = current.skip_count.min(MAX_SKIP_SCORE);
    match action {
        SkipBehaviorAction::Skip => {
            let next = (skip_count + 1).min(MAX_SKIP_SCORE);
            SkipBehaviorState::from_counts(next, current.watch_count)
        }
        SkipBehaviorAction::Watch => {
            let next = if skip_count >= AUTO_SKIP_THRESHOLD {
                skip_count.saturating_sub(2)
            } else {
                0
            };
            SkipBehaviorState::from_counts(next, current.watch_count.saturating_add(1))
        }
    }
}

pub fn clamp(start: f64, mut end: f64, duration: Option<f64>, kind: &str) -> Option<(f64, f64)> {
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
        return None;
    }
    let duration = duration.filter(|value| value.is_finite() && *value > 0.0);
    if let Some(duration) = duration {
        if start >= duration || end > duration + 15.0 {
            return None;
        }
        end = end.min(duration);
    }
    let length = end - start;
    let plausible = match kind {
        "intro" => length <= 600.0 && start <= 1200.0,
        "recap" => length <= 600.0 && start <= 900.0,
        "outro" => length <= 1800.0 && start >= duration.map_or(600.0, |d| (d / 2.0).min(600.0)),
        _ => false,
    };
    (length >= 5.0 && plausible).then_some((start, end))
}

/// IntroDB can return either unit. Prefer seconds when both are supplied.
pub fn times(value: &Value) -> Option<(f64, f64)> {
    let seconds = |seconds: &str, milliseconds: &str| {
        value[seconds]
            .as_f64()
            .or_else(|| value[milliseconds].as_f64().map(|ms| ms / 1000.0))
    };
    Some((
        seconds("start_sec", "start_ms")?,
        seconds("end_sec", "end_ms")?,
    ))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ParsedSegment {
    pub start: f64,
    pub end: f64,
    pub confidence: Option<f64>,
    pub submission_count: Option<i64>,
}

/// Parses one segment kind (`"intro"`, `"recap"`, `"outro"`) from a TheIntroDB v4
/// `/v4/media` response, choosing the highest-confidence valid window.
pub fn theintrodb_segment(
    value: &Value,
    kind: &str,
    duration: Option<f64>,
) -> Option<ParsedSegment> {
    let key = match kind {
        "intro" => "intro",
        "recap" => "recap",
        "outro" => "credits",
        _ => return None,
    };
    let entries = value.get(key)?.as_array()?;
    let mut best: Option<ParsedSegment> = None;
    for entry in entries {
        let start_val = entry.get("start_ms").filter(|v| !v.is_null());
        let end_val = entry.get("end_ms").filter(|v| !v.is_null());
        if start_val.is_none() && end_val.is_none() {
            continue;
        }
        let start = match start_val {
            Some(v) => v.as_f64()? / 1000.0,
            None => 0.0,
        };
        let end = match end_val {
            Some(v) => v.as_f64()? / 1000.0,
            None => match duration.filter(|d| d.is_finite() && *d > 0.0) {
                Some(d) => d,
                None => continue,
            },
        };
        let Some((start, end)) = clamp(start, end, duration, kind) else {
            continue;
        };
        let candidate = ParsedSegment {
            start,
            end,
            confidence: entry.get("confidence").and_then(|v| v.as_f64()),
            submission_count: entry.get("submission_count").and_then(|v| v.as_i64()),
        };
        let better = best.is_none_or(|prev| {
            candidate.submission_count.unwrap_or(0) > prev.submission_count.unwrap_or(0)
                || (candidate.submission_count == prev.submission_count
                    && candidate.confidence.unwrap_or(0.0) > prev.confidence.unwrap_or(0.0))
        });
        if better {
            best = Some(candidate);
        }
    }
    best
}

/// Parses one segment kind (`"intro"`, `"recap"`, `"outro"`) from a SkipDB
/// `/api/segments` response when its duration match is `"exact"` (<= 2s offset)
/// or `"shifted"` (<= 15s conservative offset).
pub fn skipdb_segment(value: &Value, kind: &str, duration: f64) -> Option<ParsedSegment> {
    let segment = value.get("segments")?.get(kind)?;
    let offset = segment.get("offset_ms")?.as_f64()?;
    let within_tolerance = match segment.get("match").and_then(|v| v.as_str()) {
        Some("exact") => offset.abs() <= 2000.0,
        Some("shifted") => offset.abs() <= 15_000.0,
        _ => false,
    };
    if !within_tolerance {
        return None;
    }
    let (start, end) = times(segment)?;
    let (start, end) = clamp(start, end, Some(duration), kind)?;
    Some(ParsedSegment {
        start,
        end,
        confidence: segment.get("confidence").and_then(|v| v.as_f64()),
        submission_count: segment.get("submission_count").and_then(|v| v.as_i64()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn behavior_learns_after_three_skips_and_backs_off_on_watch() {
        let mut state = SkipBehaviorState::default();
        for expected in 1..=2 {
            state = apply_skip_behavior(state, SkipBehaviorAction::Skip);
            assert_eq!(state.skip_count, expected);
            assert!(!state.auto_skip);
        }
        state = apply_skip_behavior(state, SkipBehaviorAction::Skip);
        assert_eq!(state.skip_count, 3);
        assert!(state.auto_skip);

        // Reinforced auto-skip caps at MAX_SKIP_SCORE (4).
        state = apply_skip_behavior(state, SkipBehaviorAction::Skip);
        assert_eq!(state.skip_count, 4);
        state = apply_skip_behavior(state, SkipBehaviorAction::Skip);
        assert_eq!(state.skip_count, 4);
        assert!(state.auto_skip);

        // Pressing "Watch intro" drops score below threshold immediately.
        state = apply_skip_behavior(state, SkipBehaviorAction::Watch);
        assert_eq!(state.skip_count, 2);
        assert_eq!(state.watch_count, 1);
        assert!(!state.auto_skip);

        // Watching a second time while learning resets streak to zero.
        state = apply_skip_behavior(state, SkipBehaviorAction::Watch);
        assert_eq!(state.skip_count, 0);
        assert_eq!(state.watch_count, 2);
        assert!(!state.auto_skip);
    }

    #[test]
    fn parses_theintrodb_arrays_and_null_bounds() {
        let payload = serde_json::json!({
            "intro": [
                {"start_ms": 0, "end_ms": 0},
                {"start_ms": 228664, "end_ms": 246511, "confidence": 0.9, "submission_count": 3}
            ],
            "recap": [{"start_ms": null, "end_ms": 30000}],
            "credits": [{"start_ms": 3433024, "end_ms": null}]
        });
        let intro = theintrodb_segment(&payload, "intro", Some(3500.0)).unwrap();
        assert_eq!((intro.start, intro.end), (228.664, 246.511));
        assert_eq!(intro.submission_count, Some(3));
        let recap = theintrodb_segment(&payload, "recap", Some(3500.0)).unwrap();
        assert_eq!((recap.start, recap.end), (0.0, 30.0));
        // Open-ended credits resolve against known file duration and wait otherwise.
        assert_eq!(theintrodb_segment(&payload, "outro", None), None);
        let outro = theintrodb_segment(&payload, "outro", Some(3500.0)).unwrap();
        assert_eq!((outro.start, outro.end), (3433.024, 3500.0));
    }

    #[test]
    fn parses_skipdb_exact_and_shifted_only() {
        let payload = serde_json::json!({
            "segments": {
                "intro": {"match": "shifted", "offset_ms": -5000, "start_ms": 224500, "end_ms": 241500, "confidence": 0.82},
                "recap": {"match": "agnostic", "offset_ms": 0, "start_ms": 0, "end_ms": 30000},
                "outro": {"match": "exact", "offset_ms": 9000, "start_ms": 3400000, "end_ms": 3490000}
            }
        });
        let intro = skipdb_segment(&payload, "intro", 3495.0).unwrap();
        assert_eq!((intro.start, intro.end), (224.5, 241.5));
        assert_eq!(skipdb_segment(&payload, "recap", 3495.0), None);
        assert_eq!(skipdb_segment(&payload, "outro", 3495.0), None);
    }
}
