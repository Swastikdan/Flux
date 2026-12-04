import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { gradient, rgba, useColors } from '../theme'

/** The soft scrim that keeps status-bar content readable over artwork. */
export function TopFade() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      layout={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: insets.top + 96,
      }}
      style={{
        background: gradient(
          [
            rgba(colors.canvas, 0.88),
            rgba(colors.canvas, 0.32),
            rgba(colors.canvas, 0),
          ],
          { x: 0, y: 0 },
          { x: 0, y: 1 },
        ),
      }}
    />
  )
}
