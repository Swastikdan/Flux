import { AnimationCurve, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef } from 'react'
import { gradient, rgba, useColors } from '@/theme'

type ShimmerEntry = {
  track: ViewRef | null
  bar: ViewRef | null
  width: number
  animator: Animator | null
}

const CYCLE_MS = 1350
const SWEEP_SECONDS = 1.1
const entries = new Set<ShimmerEntry>()
let cycleTimer: ReturnType<typeof setInterval> | null = null
let pendingFrame: number | null = null

function sweepEntry(entry: ShimmerEntry) {
  const bar = entry.bar
  if (!bar) return
  if (entry.width <= 0) {
    entry.width = entry.track?.getFrame().width ?? 0
  }
  const width = entry.width
  if (width <= 0) return
  const bandWidth = Math.max(32, width * 0.65)
  entry.animator?.stopAnimation(true)
  bar.setTranslation(-bandWidth, 0, 0)
  const animator = bar.animate(SWEEP_SECONDS, AnimationCurve.EaseInOut, () => {
    bar.setTranslation(width, 0, 0)
  })
  entry.animator = animator
  animator.startAnimation()
}

function runCycle() {
  for (const entry of entries) {
    sweepEntry(entry)
  }
}

function registerShimmer(entry: ShimmerEntry) {
  entries.add(entry)
  if (entries.size === 1) {
    cycleTimer = setInterval(runCycle, CYCLE_MS)
  }
  if (pendingFrame === null) {
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null
      runCycle()
    })
  }
}

function unregisterShimmer(entry: ShimmerEntry) {
  entry.animator?.stopAnimation(true)
  entry.animator = null
  entries.delete(entry)
  if (entries.size === 0) {
    if (cycleTimer !== null) {
      clearInterval(cycleTimer)
      cycleTimer = null
    }
    if (pendingFrame !== null) {
      cancelAnimationFrame(pendingFrame)
      pendingFrame = null
    }
  }
}

/**
 * Synchronized tw-shimmer-style loading block driven by a single shared timer
 * and native compositor translation so large grids/skeletons stay fast.
 */
export function ShimmerBlock({
  width,
  height,
  aspectRatio,
  radius = 8,
  base,
  fill = false,
}: {
  width?: number | `${number}%`
  height?: number | `${number}%`
  aspectRatio?: number
  radius?: number
  base?: string
  /** Fill an already-sized parent instead of declaring its own box. */
  fill?: boolean
}) {
  const colors = useColors()
  return (
    <View
      isUserInteractionEnabled={false}
      layout={fill
        ? { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' }
        : { width: width ?? '100%', height, aspectRatio, overflow: 'hidden' }}
      style={{ background: base ?? colors.hover, cornerRadius: radius }}
    >
      <ShimmerOverlay />
    </View>
  )
}

function ShimmerOverlay() {
  const colors = useColors()
  const track = useRef<ViewRef>(null)
  const bar = useRef<ViewRef>(null)

  useEffect(() => {
    const entry: ShimmerEntry = {
      track: track.current,
      bar: bar.current,
      width: track.current?.getFrame().width ?? 0,
      animator: null,
    }
    let live = true
    let raf: number | null = null
    let attempts = 0

    const attach = () => {
      if (!live) return
      entry.track = track.current
      entry.bar = bar.current
      const measured = entry.track?.getFrame().width ?? 0
      if (measured > 0 || attempts >= 4) {
        entry.width = measured
        registerShimmer(entry)
        return
      }
      attempts += 1
      raf = requestAnimationFrame(attach)
    }

    raf = requestAnimationFrame(attach)
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
      unregisterShimmer(entry)
    }
  }, [])

  return (
    <View
      ref={track}
      isUserInteractionEnabled={false}
      layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' }}
    >
      <View
        ref={bar}
        layout={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: '65%' }}
        style={{
          background: gradient(
            [
              rgba(colors.ink, 0),
              rgba(colors.ink, 0.06),
              rgba(colors.ink, 0.13),
              rgba(colors.ink, 0.06),
              rgba(colors.ink, 0),
            ],
            { x: 0, y: 0 },
            { x: 1, y: 0.18 },
          ),
        }}
      />
    </View>
  )
}
