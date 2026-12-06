import { AnimationCurve, View, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef } from 'react'
import { gradient, rgba, useColors } from '@/theme'

/**
 * A loading block with a highlight that sweeps across it. Only the highlight's
 * translation changes, so the animation stays off the layout and paint paths.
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
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let attempts = 0
    const run = () => {
      if (!live) return
      const node = bar.current
      const width = track.current?.getFrame().width ?? 0
      if (!node || width <= 0) {
        attempts += 1
        if (attempts < 60) timer = setTimeout(run, 50)
        return
      }
      attempts = 0
      node.setTranslation(-Math.max(24, width * 0.6), 0, 0)
      node.animate(1.25, AnimationCurve.Linear, () => {
        node.setTranslation(width, 0, 0)
      }).startAnimation()
      timer = setTimeout(run, 1600)
    }
    timer = setTimeout(run, 40)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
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
        layout={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: '60%' }}
        style={{
          background: gradient(
            [rgba(colors.ink, 0), rgba(colors.ink, 0.09), rgba(colors.ink, 0)],
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ),
        }}
      />
    </View>
  )
}
