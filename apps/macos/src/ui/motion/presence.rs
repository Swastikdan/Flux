//! Mount/unmount bookkeeping for exit animations.

use std::time::{Duration, Instant};

/// Mount bookkeeping for an exit animation.
///
/// GPUI removes an element as soon as its parent stops rendering it. A presence
/// wrapper keeps a closing child mounted until its exit tween has finished.
/// This struct is only the state machine; the wrapper element itself follows in
/// a later pass.
///
/// `value` is the last sampled presence value (normally set by the future
/// wrapper from its tween), `visible` says whether the child must stay mounted,
/// and `closing_since` marks when the current close began.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PresenceState {
    pub value: f32,
    pub visible: bool,
    pub closing_since: Option<Instant>,
}

impl PresenceState {
    /// A hidden, unmounted presence.
    pub const fn new() -> Self {
        Self {
            value: 0.0,
            visible: false,
            closing_since: None,
        }
    }

    /// Advance the mount state from the owner's `open` flag.
    ///
    /// Returns the tween target for this frame, or `None` once a closed
    /// presence has finished its exit and should be unmounted. Reopening while
    /// the exit is running clears `closing_since`; the tween then reverses from
    /// its current value.
    ///
    /// This does not sample `value`; the wrapper records that from its tween.
    pub fn advance(&mut self, open: bool, now: Instant, exit: Duration) -> Option<f32> {
        let target = presence_target(open, self, now, exit);

        if open {
            self.visible = true;
            self.closing_since = None;
        } else if self.visible {
            self.closing_since.get_or_insert(now);
        }

        if target.is_none() {
            self.visible = false;
            self.closing_since = None;
        }

        target
    }
}

impl Default for PresenceState {
    fn default() -> Self {
        Self::new()
    }
}

/// The tween target for a presence-backed child.
///
/// - `Some(1.0)` while `open`.
/// - `Some(0.0)` while a visible presence is closing and its `exit` window has
///   not elapsed.
/// - `None` when there is nothing to mount, or when the exit has completed.
///
/// This is a pure query. Use [`PresenceState::advance`] to update the
/// `visible`/`closing_since` bookkeeping.
pub fn presence_target(
    open: bool,
    state: &PresenceState,
    now: Instant,
    exit: Duration,
) -> Option<f32> {
    if open {
        return Some(1.0);
    }

    if !state.visible {
        return None;
    }

    match state.closing_since {
        Some(since) if now.saturating_duration_since(since) >= exit => None,
        _ => Some(0.0),
    }
}
