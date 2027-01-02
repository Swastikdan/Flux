import { AnimationCurve, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useContext, useEffect, useRef, useState } from 'react'
import { MotionAllowed } from '@/components/Shimmer'
import { Text, type AppTextProps } from '@/components/Text'

/** A pointer passing over a card on its way elsewhere should not start anything. */
const DWELL_MS = 400
const PAUSE_MS = 1200
const POINTS_PER_SECOND = 40
const GAP = 40

type MarqueeTextProps = Omit<AppTextProps, 'numberOfLines' | 'layout'> & {
  /** Whether the pointer is over the card. */
  hovered: boolean
}

/** One line of text that scrolls round while hovered if it is cut off. At rest it is a plain label. */
export function MarqueeText({ hovered, ...props }: MarqueeTextProps) {
  const motionAllowed = useContext(MotionAllowed)
  const active = hovered && motionAllowed
  const [dwelled, setDwelled] = useState(false)
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => setDwelled(true), DWELL_MS)
    return () => {
      clearTimeout(timer)
      setDwelled(false)
    }
  }, [active])
  return active && dwelled ? <MovingText {...props} /> : <Text {...props} numberOfLines={1} />
}

/** The render server moves the text, so JavaScript only wakes once per round. */
function MovingText(props: Omit<AppTextProps, 'numberOfLines' | 'layout'>) {
  const box = useRef<ViewRef>(null)
  const track = useRef<ViewRef>(null)
  const label = useRef<ViewRef>(null)
  const [width, setWidth] = useState<number>()

  useEffect(() => {
    const full = label.current?.getFrame().width ?? 0
    const visible = box.current?.getFrame().width ?? 0
    setWidth(visible > 0 && full > visible + 1 ? full : 0)
  }, [props.children])

  useEffect(() => {
    const node = track.current
    if (!node || !width) return
    const distance = width + GAP
    const seconds = distance / POINTS_PER_SECOND
    let animator: Animator | undefined
    let timer: ReturnType<typeof setTimeout>
    const round = () => {
      node.setTranslation(0, 0, 0)
      animator = node.animate(seconds, AnimationCurve.Linear, () => {
        node.setTranslation(-distance, 0, 0)
      })
      animator.startAnimation()
      timer = setTimeout(round, seconds * 1000 + PAUSE_MS)
    }
    round()
    return () => {
      clearTimeout(timer)
      animator?.stopAnimation(true)
    }
  }, [width])

  // The text fits, so the plain label already shows all of it.
  if (width === 0) return <Text {...props} numberOfLines={1} />
  return (
    <View ref={box} layout={{ width: '100%', overflow: 'hidden' }}>
      {/* Wider than any title, so the text lays out at its full length. */}
      <View
        ref={track}
        isUserInteractionEnabled={false}
        layout={{ width: 8000, flexDirection: 'row', gap: GAP }}
      >
        <View ref={label} layout={{ flexShrink: 0 }}>
          <Text {...props} numberOfLines={1} />
        </View>
        {width ? <Text {...props} numberOfLines={1} layout={{ flexShrink: 0 }} /> : null}
      </View>
    </View>
  )
}
