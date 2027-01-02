import { View, type ViewRef } from 'nitro-ui-renderer'
import { useLayoutEffect, useRef } from 'react'
import { useColors } from '@/theme'

const SIZE = 20
const HALF = SIZE / 2
const CHIP_PADDING = 3

export const PROGRESS_CHIP_SIZE = SIZE + 2 * CHIP_PADDING

function Ring({ left, color }: { left: number; color: string }) {
  return (
    <View
      layout={{ position: 'absolute', left, top: 0, width: SIZE, height: SIZE, borderWidth: 2 }}
      style={{ borderColor: color, cornerRadius: HALF }}
    />
  )
}

/** One side of the ring: a half circle turned into view from behind the other side's clip. */
function Side({ side, degrees }: { side: 'left' | 'right'; degrees: number }) {
  const colors = useColors()
  const turn = useRef<ViewRef>(null)
  useLayoutEffect(() => turn.current?.setRotation(degrees), [degrees])
  const right = side === 'right'
  return (
    <View
      layout={{ position: 'absolute', left: right ? HALF : 0, top: 0, width: HALF, height: SIZE, overflow: 'hidden' }}
    >
      <View
        ref={turn}
        layout={{ position: 'absolute', left: right ? -HALF : 0, top: 0, width: SIZE, height: SIZE }}
      >
        <View
          layout={{ position: 'absolute', left: right ? 0 : HALF, top: 0, width: HALF, height: SIZE, overflow: 'hidden' }}
        >
          <Ring left={right ? 0 : -HALF} color={colors.brand} />
        </View>
      </View>
    </View>
  )
}

/** Watched share of a title, filling clockwise from the top. */
export function ProgressRing({ value }: { value: number }) {
  const degrees = Math.min(1, Math.max(0.02, value)) * 360
  return (
    <View layout={{ width: SIZE, height: SIZE }}>
      <Ring left={0} color="rgba(255,255,255,0.28)" />
      <Side side="right" degrees={Math.min(180, degrees)} />
      <Side side="left" degrees={Math.max(0, degrees - 180)} />
    </View>
  )
}

/** The ring on a dark disc, so it reads on any artwork or page. */
export function ProgressChip({ value }: { value: number }) {
  return (
    <View
      isUserInteractionEnabled={false}
      layout={{ padding: CHIP_PADDING }}
      style={{ background: 'rgba(0,0,0,0.72)', cornerRadius: PROGRESS_CHIP_SIZE / 2 }}
    >
      <ProgressRing value={value} />
    </View>
  )
}
