import { useEffect, useRef, useState } from "react";

/**
 * Turns a raw `loading` flag into "should the placeholder be on screen".
 *
 * - Loads that finish within `delay` never show a placeholder at all, so a
 *   cached page does not blink skeleton → content for a single frame.
 * - Once a placeholder appears it stays for at least `minVisible`, so a load
 *   that finishes just after the delay does not flash it on and straight off.
 *
 * While the delay is pending callers should paint the bare canvas (or any
 * real content they already have), not the placeholder.
 */
export function useDeferredLoading(
  loading: boolean,
  { delay = 160, minVisible = 320 }: { delay?: number; minVisible?: number } = {},
): boolean {
  const [visible, setVisible] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (loading && !visible) {
      const timer = setTimeout(() => {
        shownAt.current = Date.now();
        setVisible(true);
      }, delay);
      return () => clearTimeout(timer);
    }
    if (!loading && visible) {
      const remaining = minVisible - (Date.now() - shownAt.current);
      const timer = setTimeout(() => setVisible(false), Math.max(0, remaining));
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [loading, visible, delay, minVisible]);

  return visible;
}

/**
 * Phase helper for `Reveal`: while a load is too young to show a skeleton the
 * page reports "pending" (paint the canvas only); once the deferred skeleton
 * is up it holds "loading" for its minimum time even if data has arrived.
 */
export function useLoadingPhase(loading: boolean): "pending" | "loading" | "done" {
  const visible = useDeferredLoading(loading);
  if (visible) return "loading";
  return loading ? "pending" : "done";
}
