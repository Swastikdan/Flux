/**
 * Shared bounded `requestAnimationFrame` layout-measurement scheduler.
 * Replaces duplicated 4–8 frame layout retry loops across animated tabs, menus, and text clamp checks.
 */
export function createLayoutScheduler(maxAttempts = 8) {
  let active = true
  let frame: number | null = null

  const cancel = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }

  /**
   * Calls `measure()` immediately (or on next frame if `defer` is true).
   * If `measure()` returns `false`, retries on subsequent animation frames up to `maxAttempts`.
   */
  const run = (measure: () => boolean, defer = false) => {
    cancel()
    const step = (attempt: number) => {
      if (!active) return
      frame = null
      if (!measure() && attempt < maxAttempts) {
        frame = requestAnimationFrame(() => step(attempt + 1))
      }
    }
    if (defer) {
      frame = requestAnimationFrame(() => step(0))
    } else {
      step(0)
    }
  }

  const dispose = () => {
    active = false
    cancel()
  }

  return { run, cancel, dispose }
}
