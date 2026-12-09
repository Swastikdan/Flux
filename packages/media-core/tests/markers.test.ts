import { describe, expect, test } from "bun:test";
import {
  AUTO_SKIP_THRESHOLD,
  MAX_SKIP_SCORE,
  applySkipBehavior,
  watchSegmentLabel,
} from "../src/markers";

describe("intelligent skip behavior", () => {
  test("arms auto-skip after 3 skips, caps at 4, and backs off on watch", () => {
    let state = applySkipBehavior(null, "skip");
    expect(state).toEqual({ skipCount: 1, watchCount: 0, autoSkip: false });

    state = applySkipBehavior(state, "skip");
    expect(state).toEqual({ skipCount: 2, watchCount: 0, autoSkip: false });

    state = applySkipBehavior(state, "skip");
    expect(state.skipCount).toBe(AUTO_SKIP_THRESHOLD);
    expect(state.autoSkip).toBe(true);

    state = applySkipBehavior(state, "skip");
    expect(state.skipCount).toBe(MAX_SKIP_SCORE);
    state = applySkipBehavior(state, "skip");
    expect(state.skipCount).toBe(MAX_SKIP_SCORE);

    state = applySkipBehavior(state, "watch");
    expect(state).toEqual({ skipCount: 2, watchCount: 1, autoSkip: false });

    state = applySkipBehavior(state, "watch");
    expect(state).toEqual({ skipCount: 0, watchCount: 2, autoSkip: false });
  });

  test("formats watch labels", () => {
    expect(watchSegmentLabel("intro")).toBe("Watch intro");
    expect(watchSegmentLabel("recap")).toBe("Watch recap");
  });
});
