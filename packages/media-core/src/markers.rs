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

pub fn apply_skip_behavior(current: SkipBehaviorState, action: SkipBehaviorAction) -> SkipBehaviorState {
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
}
