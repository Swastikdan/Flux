import { useDesktopInteraction } from 'nitro-ui-desktop'
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import muteIcon from '@/assets/icons/mute.svg'
import volumeHighIcon from '@/assets/icons/volume-high.svg'
import volumeLowIcon from '@/assets/icons/volume-low.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { useColors } from '@/theme'

const TRACK = 108
const EDGE = 12
const THUMB = 13

/** Opens while the pointer is over the button or the slider, and stays open during a drag. */
export function useVolumeHover() {
  const [open, setOpen] = useState(false)
  const inside = useRef({ button: false, slider: false })
  const dragging = useRef(false)
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = () => {
    if (leaving.current) clearTimeout(leaving.current)
    leaving.current = null
  }
  const leave = () => {
    cancel()
    if (inside.current.button || inside.current.slider || dragging.current) return
    // Time to cross from the button to the slider.
    leaving.current = setTimeout(() => setOpen(false), 280)
  }
  useEffect(() => cancel, [])
  // Kept apart because the pointer can enter the slider before it leaves the button.
  const hover = (part: 'button' | 'slider') => (next: boolean) => {
    inside.current[part] = next
    if (!next) return leave()
    cancel()
    setOpen(true)
  }
  return {
    open,
    hoverButton: hover('button'),
    hoverSlider: hover('slider'),
    drag: (next: boolean) => {
      dragging.current = next
      if (!next) leave()
    },
  }
}

/** A view removed under the pointer never reports it leaving, so unmounting does. */
function useHoverArea(onHover: (inside: boolean) => void) {
  const area = useRef<ViewRef>(null)
  const latest = useRef(onHover)
  latest.current = onHover
  useDesktopInteraction(area, { onHoverChange: onHover })
  useEffect(() => () => latest.current(false), [])
  return area
}

/** Mute button. The player draws VolumeSlider above its other controls while `onHover` is true. */
export function VolumeButton({
  size,
  level,
  muted,
  background,
  onHover,
  onMute,
}: {
  size: number
  level: number
  muted: boolean
  background: string
  onHover: (inside: boolean) => void
  onMute: () => void
}) {
  const colors = useColors()
  const area = useHoverArea(onHover)
  const shown = muted ? 0 : level
  return (
    <View ref={area} layout={{ width: size, height: size }}>
      <Pressable
        onPress={onMute}
        pressScale={0.92}
        layout={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
        style={{ background: muted ? colors.brand : background, cornerRadius: 999 }}
      >
        <Icon
          source={shown === 0 ? muteIcon : shown < 50 ? volumeLowIcon : volumeHighIcon}
          size={19}
          color={muted ? colors.onBrand : colors.ink}
        />
      </Pressable>
    </View>
  )
}

export function VolumeSlider({
  shown,
  top,
  right,
  width,
  onLevel,
  onHover,
  onDrag,
}: {
  shown: number
  /** Bottom edge of the button, so the pointer never leaves both on its way down. */
  top: number
  right: number
  width: number
  onLevel: (percent: number) => void
  onHover: (inside: boolean) => void
  onDrag: (dragging: boolean) => void
}) {
  const colors = useColors()
  const area = useHoverArea(onHover)
  const track = useRef<ViewRef>(null)
  const pointer = useRef(0)
  const latest = useRef(onLevel)
  latest.current = onLevel
  const drag = useRef(onDrag)
  drag.current = onDrag
  // The hit area is taller than the track, so both ends are easy to reach.
  const levelAt = (y: number) =>
    Math.round(Math.max(0, Math.min(1, 1 - (y - EDGE) / TRACK)) * 100)
  useDesktopInteraction(track, {
    cursor: 'pointer',
    onPointerMove: (_, y) => {
      pointer.current = y
    },
  })
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => latest.current(levelAt(pointer.current))
    const pan = new PanGestureRecognizer()
    let origin = 0
    pan.onPan = (gesture, view) => {
      if (gesture.state === GestureRecognizerState.Began) {
        origin = pointer.current
        drag.current(true)
      }
      if (
        gesture.state === GestureRecognizerState.Ended ||
        gesture.state === GestureRecognizerState.Cancelled
      )
        drag.current(false)
      latest.current(levelAt(origin + gesture.translation(view).y))
    }
    return [tap, pan]
  }, [])
  useEffect(
    () => () => {
      drag.current(false)
      gestures.forEach((gesture) => gesture.dispose())
    },
    [gestures],
  )
  return (
    <View ref={area} layout={{ position: 'absolute', top, right, width, paddingTop: 8 }}>
    <View
      layout={{
        width,
        height: TRACK + 2 * EDGE + 20,
        alignItems: 'center',
        borderWidth: 1,
      }}
      style={{
        background: colors.elevated,
        borderColor: colors.line,
        cornerRadius: 12,
        boxShadow: colors.shadows.menuShadow,
      }}
    >
      <View
        ref={track}
        gestureRecognizers={gestures}
        layout={{ width: '100%', height: TRACK + 2 * EDGE, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          layout={{ width: 5, height: TRACK, justifyContent: 'flex-end', overflow: 'hidden' }}
          style={{ background: colors.hover, cornerRadius: 999 }}
        >
          <View
            layout={{ width: 5, height: (TRACK * shown) / 100 }}
            style={{ background: colors.ink, cornerRadius: 999 }}
          />
        </View>
        <View
          isUserInteractionEnabled={false}
          layout={{
            position: 'absolute',
            left: (width - 2 - THUMB) / 2,
            top: EDGE + TRACK * (1 - shown / 100) - THUMB / 2,
            width: THUMB,
            height: THUMB,
          }}
          style={{ background: colors.ink, cornerRadius: 999 }}
        />
      </View>
      <Text weight="bold" fontSize={11} color={colors.muted}>
        {String(shown)}
      </Text>
    </View>
    </View>
  )
}
