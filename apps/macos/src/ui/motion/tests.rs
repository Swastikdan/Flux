//! Motion engine tests: tokens, easing curves, springs, tweens and presence.

use std::time::Instant;

use super::*;

#[test]
fn springs_settle_on_target_and_keep_velocity_when_retargeted() {
    let (mut x, mut v) = (0., 0.);
    let mut frames = 0;
    while !Spring::LEAD.step(&mut x, &mut v, 100., 1. / 60.) {
        frames += 1;
        assert!(frames < 120, "a spring settles within two seconds");
    }
    assert_eq!((x, v), (100., 0.));

    Spring::TRAIL.step(&mut x, &mut v, 0., 1. / 60.);
    let moving = v;
    Spring::TRAIL.step(&mut x, &mut v, 200., 1. / 60.);
    assert!(
        moving < 0. && x < 100.,
        "a retarget continues from the current motion"
    );
}

const EASINGS: [Easing; 6] = [
    Easing::Standard,
    Easing::Enter,
    Easing::Exit,
    Easing::InOut,
    Easing::Linear,
    Easing::OutQuint,
];

fn linear_spec(millis: u64) -> MotionSpec {
    MotionSpec::new(
        Duration::from_millis(millis),
        Duration::ZERO,
        Easing::Linear,
    )
}

fn assert_close(actual: f32, expected: f32) {
    assert!(
        (actual - expected).abs() <= 1e-5,
        "expected {expected}, got {actual}"
    );
}

#[test]
fn easing_endpoints_are_exact_and_clamped() {
    for easing in EASINGS {
        assert_eq!(easing.sample(0.0), 0.0, "{easing:?} at 0");
        assert_eq!(easing.sample(1.0), 1.0, "{easing:?} at 1");
        assert_eq!(easing.sample(-2.0), 0.0, "{easing:?} below 0");
        assert_eq!(easing.sample(2.0), 1.0, "{easing:?} above 1");
    }
}

#[test]
fn easing_is_monotonic_and_in_range() {
    for easing in EASINGS {
        let mut previous = 0.0;
        for step in 0..=1000 {
            let t = step as f32 / 1000.0;
            let value = easing.sample(t);

            assert!(
                (0.0..=1.0).contains(&value),
                "{easing:?} left the unit range at {t}: {value}"
            );
            assert!(
                value + 1e-5 >= previous,
                "{easing:?} went backwards at {t}: {previous} -> {value}"
            );
            previous = value;
        }
    }
}

#[test]
fn bezier_sampling_matches_reference_values() {
    // Values computed by solving x(u) = t with bisection at high precision.
    let references = [
        (Easing::Standard, [0.398124, 0.965983, 0.999865]),
        (Easing::Enter, [0.494391, 0.971779, 0.999878]),
        (Easing::Exit, [0.018373, 0.324815, 0.843750]),
        (Easing::InOut, [0.008943, 0.500000, 0.991057]),
    ];
    let times = [0.1, 0.5, 0.9];

    for (easing, expected) in references {
        for (t, expected) in times.into_iter().zip(expected) {
            let actual = easing.sample(t);
            assert!(
                (actual - expected).abs() <= 1e-4,
                "{easing:?} at {t}: expected {expected}, got {actual}"
            );
        }
    }
}

#[test]
fn motion_tokens_match_the_documented_values() {
    assert_eq!(MotionSpec::instant().duration, Duration::from_millis(90));
    assert_eq!(MotionSpec::fast().duration, Duration::from_millis(140));
    assert_eq!(MotionSpec::base().duration, Duration::from_millis(200));
    assert_eq!(MotionSpec::slow().duration, Duration::from_millis(300));
    assert_eq!(
        MotionSpec::overlay_in().duration,
        Duration::from_millis(180)
    );
    assert_eq!(
        MotionSpec::overlay_out().duration,
        Duration::from_millis(140)
    );
    assert_eq!(MotionSpec::hero().duration, Duration::from_millis(700));

    assert_eq!(MotionSpec::overlay_in().easing, Easing::Enter);
    assert_eq!(MotionSpec::overlay_out().easing, Easing::Exit);
    assert_eq!(MotionSpec::hero().easing, Easing::Standard);
}

#[test]
fn tween_advances_and_stops_at_target() {
    let now = Instant::now();
    let spec = linear_spec(200);
    let mut state = TweenState::new(1.0, spec, now);

    assert_eq!(state.value, 0.0);
    assert!(!state.advance(1.0, spec, now));

    assert!(!state.advance(1.0, spec, now + Duration::from_millis(100)));
    assert_close(state.value, 0.5);

    assert!(state.advance(1.0, spec, now + Duration::from_millis(200)));
    assert_eq!(state.value, 1.0);
    assert!(state.done);

    // Settled with an unchanged target: still done, no further movement.
    assert!(state.advance(1.0, spec, now + Duration::from_secs(1)));
    assert_eq!(state.value, 1.0);
}

#[test]
fn tween_delay_holds_then_starts() {
    let now = Instant::now();
    let spec = MotionSpec::new(
        Duration::from_millis(200),
        Duration::from_millis(100),
        Easing::Linear,
    );
    let mut state = TweenState::new(1.0, spec, now);

    assert!(!state.advance(1.0, spec, now + Duration::from_millis(50)));
    assert_eq!(state.value, 0.0);

    assert!(!state.advance(1.0, spec, now + Duration::from_millis(150)));
    assert_close(state.value, 0.25);

    assert!(state.advance(1.0, spec, now + Duration::from_millis(300)));
    assert_eq!(state.value, 1.0);
}

#[test]
fn tween_interruption_rebases_from_current_value() {
    let now = Instant::now();
    let spec = linear_spec(200);
    let mut state = TweenState::new(1.0, spec, now);

    state.advance(1.0, spec, now + Duration::from_millis(100));
    let midpoint = state.value;
    assert_close(midpoint, 0.5);

    // Reverse at the midpoint: the next frame continues from 0.5 and
    // starts a fresh 200 ms run back to zero.
    assert!(!state.advance(0.0, spec, now + Duration::from_millis(100)));
    assert_close(state.value, midpoint);
    assert_close(state.from, midpoint);
    assert_eq!(state.target, 0.0);

    assert!(!state.advance(0.0, spec, now + Duration::from_millis(200)));
    assert_close(state.value, 0.25);

    assert!(state.advance(0.0, spec, now + Duration::from_millis(300)));
    assert_eq!(state.value, 0.0);
}

#[test]
fn tween_to_current_value_settles_immediately() {
    let now = Instant::now();
    let spec = linear_spec(200);
    let mut state = TweenState::new(1.0, spec, now);

    state.advance(1.0, spec, now + Duration::from_millis(100));
    let midpoint = state.value;

    assert!(state.advance(midpoint, spec, now + Duration::from_millis(100)));
    assert!(state.done);
    assert_eq!(state.value, midpoint);
}

#[test]
fn zero_target_mount_is_already_settled() {
    let now = Instant::now();
    let state = TweenState::new(0.0, MotionSpec::fast(), now);

    assert!(state.done);
    assert_eq!(state.value, 0.0);
}

#[test]
fn presence_opens_closes_and_unmounts() {
    let now = Instant::now();
    let exit = Duration::from_millis(140);
    let mut state = PresenceState::new();

    assert_eq!(presence_target(false, &state, now, exit), None);
    assert_eq!(state.advance(true, now, exit), Some(1.0));
    assert!(state.visible);

    let close_at = now + Duration::from_millis(10);
    assert_eq!(state.advance(false, close_at, exit), Some(0.0));
    assert_eq!(state.closing_since, Some(close_at));
    assert!(state.visible);

    // Still inside the exit window.
    assert_eq!(
        state.advance(false, close_at + Duration::from_millis(100), exit),
        Some(0.0)
    );
    assert!(state.visible);

    // Exit finished: the wrapper should unmount.
    assert_eq!(
        state.advance(false, close_at + Duration::from_millis(150), exit),
        None
    );
    assert!(!state.visible);
    assert_eq!(state.closing_since, None);
}

#[test]
fn presence_reopen_cancels_the_exit() {
    let now = Instant::now();
    let exit = Duration::from_millis(140);
    let mut state = PresenceState::new();

    state.advance(true, now, exit);
    state.advance(false, now + Duration::from_millis(10), exit);

    assert_eq!(
        state.advance(true, now + Duration::from_millis(20), exit),
        Some(1.0)
    );
    assert!(state.visible);
    assert_eq!(state.closing_since, None);
}
