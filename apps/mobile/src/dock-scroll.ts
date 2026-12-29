// Use the last turning point, so slow drags accumulate and tiny reversals don't flicker.
export function createDockScroll() {
  let offset = 0
  let anchor = 0
  let hidden = false
  let notify: ((hidden: boolean) => void) | undefined

  return {
    activate(listener: (hidden: boolean) => void) {
      anchor = offset
      hidden = false
      notify = listener
      listener(false)
      return () => {
        notify = undefined
      }
    },
    scroll(y: number) {
      if (!Number.isFinite(y)) return
      offset = Math.max(0, y)
      if (!notify) return
      if (hidden) {
        anchor = Math.max(anchor, offset)
        if (offset > 8 && anchor - offset < 10) return
      } else {
        anchor = Math.min(anchor, offset)
        if (offset - anchor < 28) return
      }
      anchor = offset
      hidden = !hidden
      notify(hidden)
    },
  }
}
