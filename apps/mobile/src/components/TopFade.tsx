import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { gradient, rgba, useColors } from '@/theme'

/** The soft scrim that keeps status-bar content readable over artwork. */
export function TopFade({ color }: { color?: string } = {}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const height = insets.top + 72
  const scrim = color ?? colors.canvas
  return (
    <View
      isUserInteractionEnabled={false}
      layout={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height,
      }}
      style={{
        background: gradient(
          [rgba(scrim, 0.92), rgba(scrim, 0.78), rgba(scrim, 0)],
          { x: 0, y: 0 },
          { x: 0, y: 1 },
          [0, insets.top / height, 1],
        ),
      }}
    />
  )
}
