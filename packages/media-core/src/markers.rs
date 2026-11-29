use serde_json::Value;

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
