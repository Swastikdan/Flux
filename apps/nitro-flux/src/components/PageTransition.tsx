import { Platform } from 'nitro-ui-core'
import { AnimationCurve, View, type ViewRef } from 'nitro-ui-renderer'
import { useLayoutEffect, useRef, type ComponentType, type ReactNode } from 'react'
import { useColors } from '../theme'

const MAX_MEASURE_FRAMES = 12

/**
 * Slides a pushed page in from the right, the mobile app's push card. iOS already
 * slides native pushes, so only Android adds the slide on top of its native fade.
 */
export function PageEnter({ children }: { children: ReactNode }) {
  const colors = useColors()
  const page = useRef<ViewRef>(null)

  useLayoutEffect(() => {
    if (Platform.OS !== 'android') return
    let frames = 0
    let frame = 0
    const start = () => {
      const node = page.current
      if (!node) return
      const width = node.getFrame().width
      if (width <= 0 && frames++ < MAX_MEASURE_FRAMES) {
        frame = requestAnimationFrame(start)
        return
      }
      node.setTranslation(width > 0 ? width : 0, 0, 0)
      node.animate(0.3, AnimationCurve.EaseOut, () => {
        node.setTranslation(0, 0, 0)
      }).startAnimation()
    }
    start()
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <View ref={page} layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {children}
    </View>
  )
}

export function withPageEnter<Props extends object>(Screen: ComponentType<Props>) {
  function EnteringScreen(props: Props) {
    return (
      <PageEnter>
        <Screen {...props} />
      </PageEnter>
    )
  }
  return EnteringScreen
}
