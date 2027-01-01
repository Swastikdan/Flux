import { desktop, tv, useDesktopInteraction } from '@/desktop'
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AnimationCurve,
  GestureRecognizerState,
  LongPressGestureRecognizer,
  TapGestureRecognizer,
  View,
  type Animator,
  type ViewProps,
  type ViewRef,
} from 'nitro-ui-renderer'
import { MotionAllowed } from '@/components/Shimmer'
import { triggerHaptic, type HapticStyle } from '@/haptics'
import { pressAnchor } from '@/press-anchor'
import { hoverShade, useColors } from '@/theme'

const MIN_TOUCH_TARGET = 48

type PressableProps = Omit<ViewProps, 'children' | 'gestureRecognizers'> & {
  children?: ReactNode
  onPress?: () => void
  onPressIn?: () => void
  onLongPress?: () => void
  haptic?: HapticStyle
  longHaptic?: HapticStyle
  disabled?: boolean
  pressScale?: number
  pressOpacity?: number
  allowableMovement?: number
  enforceMinSize?: boolean
  cursor?: 'pointer' | 'default'
  /** Name shown when the pointer rests on an icon-only control. */
  tooltip?: string
  /**
   * Fill while the pointer is over the control, or `false` for none. By default a control with a fill or rounded shape
   * gets a shade of its own colour.
   */
  hoverFill?: string | false
}

type FrameLike = { x: number; y: number; width: number; height: number }

function frameCenter(frame: FrameLike) {
  return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
}

/**
 * Android focuses any view with a tap gesture, and the remote's centre button taps it. The pointer version reacts to
 * finger travel, and would read a held centre button as a tap.
 */
function RemotePressable({
  onPress,
  onPressIn,
  onLongPress,
  disabled = false,
  cursor = 'pointer',
  haptic: _haptic,
  longHaptic: _longHaptic,
  pressScale: _pressScale,
  pressOpacity: _pressOpacity,
  allowableMovement: _allowableMovement,
  enforceMinSize: _enforceMinSize,
  tooltip: _tooltip,
  hoverFill: _hoverFill,
  ...props
}: PressableProps) {
  const actions = useRef({ onPress, onPressIn, onLongPress })
  actions.current = { onPress, onPressIn, onLongPress }
  const holds = Boolean(onLongPress)
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = (_, view) => {
      pressAnchor.current = view.getFrameInWindow()
      actions.current.onPressIn?.()
      actions.current.onPress?.()
    }
    if (!holds) return [tap]
    const hold = new LongPressGestureRecognizer()
    hold.onLongPress = ({ state }, view) => {
      if (state !== GestureRecognizerState.Began) return
      pressAnchor.current = view.getFrameInWindow()
      actions.current.onLongPress?.()
    }
    return [tap, hold]
  }, [holds])
  useEffect(
    () => () => {
      for (const gesture of gestures) gesture.dispose()
    },
    [gestures],
  )
  // A backdrop that closes a menu is a touch target. The remote has a Back button.
  const focusable = !disabled && cursor !== 'default' && Boolean(onPress || onLongPress)
  return <View {...props} gestureRecognizers={focusable ? gestures : undefined} />
}

function PointerPressable({
  children,
  onPress,
  onPressIn,
  onLongPress,
  haptic,
  longHaptic,
  disabled = false,
  pressScale = 0.97,
  pressOpacity = 0.85,
  allowableMovement = 8,
  enforceMinSize = !desktop,
  cursor = 'pointer',
  tooltip,
  hoverFill,
  style,
  layout,
  ...props
}: PressableProps) {
  const targetRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  const clickable = !disabled && Boolean(onPress || onLongPress)
  const colors = useColors()
  const [hovered, setHovered] = useState(false)
  const shaped = style?.background !== undefined || style?.cornerRadius !== undefined
  if (hovered && !clickable) setHovered(false)
  const shownStyle =
    hovered && hoverFill !== false
      ? { ...style, background: hoverFill ?? (hoverShade(style?.background, colors.ink) as string) }
      : style
  useDesktopInteraction(desktop && clickable ? targetRef : emptyRef, {
    cursor: clickable ? cursor : undefined,
    tooltip,
    // Listens even while `hoverFill` is false: a row that gets deselected later must know the pointer has left.
    onHoverChange: shaped || hoverFill !== undefined ? setHovered : undefined,
    onSecondaryClick:
      disabled || !onLongPress
        ? undefined
        : ({ windowX, windowY }) => {
            pressAnchor.current = { x: windowX, y: windowY, width: 0, height: 0 }
            onLongPress()
          },
  })
  const motionAllowed = useContext(MotionAllowed)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const animatorRef = useRef<Animator | null>(null)
  const longFired = useRef(false)
  const startCenter = useRef<{ x: number; y: number } | null>(null)
  const restOpacity = style?.opacity ?? 1
  const stateRef = useRef({
    onPress,
    onPressIn,
    onLongPress,
    haptic,
    longHaptic,
    pressScale: motionAllowed ? pressScale : 1,
    pressOpacity,
    restOpacity,
  })
  stateRef.current = {
    onPress,
    onPressIn,
    onLongPress,
    haptic,
    longHaptic,
    pressScale: motionAllowed ? pressScale : 1,
    pressOpacity,
    restOpacity,
  }

  const recognizer = useMemo(() => {
    const gesture = new LongPressGestureRecognizer()
    gesture.minimumPressDuration = 0
    gesture.allowableMovement = allowableMovement
    gesture.onLongPress = ({ state }, view) => {
      if (disabled) return
      const current = stateRef.current
      if (state === GestureRecognizerState.Began) {
        const frame = view.getFrameInWindow()
        startCenter.current = frameCenter(frame)
        if (desktop) pressAnchor.current = frame
        current.onPressIn?.()
        longFired.current = false
        animatorRef.current?.stopAnimation(true)
        const shrink = view.animate(0.09, AnimationCurve.EaseOut, () => {
          view.setScale(current.pressScale, current.pressScale, current.pressScale)
          view.opacity = current.restOpacity * current.pressOpacity
        })
        animatorRef.current = shrink
        shrink.startAnimation()
        // A pointer opens the same menu with a secondary click instead.
        if (!desktop && current.onLongPress) {
          timer.current = setTimeout(() => {
            longFired.current = true
            triggerHaptic(stateRef.current.longHaptic ?? 'longPress')
            stateRef.current.onLongPress?.()
          }, 520)
        }
        return
      }
      if (
        state !== GestureRecognizerState.Ended &&
        state !== GestureRecognizerState.Cancelled &&
        state !== GestureRecognizerState.Failed
      )
        return
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      animatorRef.current?.stopAnimation(true)
      const restore = view.animateSpring(0.32, 0.64, () => {
        view.setScale(1, 1, 1)
        view.opacity = current.restOpacity
      })
      animatorRef.current = restore
      restore.startAnimation()
      const endCenter = frameCenter(view.getFrameInWindow())
      const shifted =
        startCenter.current !== null &&
        Math.hypot(endCenter.x - startCenter.current.x, endCenter.y - startCenter.current.y) > 4
      startCenter.current = null
      if (state === GestureRecognizerState.Ended && !longFired.current && !shifted) {
        if (current.haptic && current.onPress) triggerHaptic(current.haptic)
        current.onPress?.()
        if (!current.haptic && current.onPress) triggerHaptic('tap')
      }
      longFired.current = false
    }
    return gesture
  }, [allowableMovement, disabled])

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      recognizer.dispose()
    }
  }, [recognizer])

  // An action like Scan library disables itself on release. Replacing its
  // recognizer must not freeze the spring halfway back to the resting style.
  useEffect(() => {
    return () => {
      animatorRef.current?.stopAnimation(true)
      animatorRef.current = null
    }
  }, [])

  return (
    <View
      ref={desktop && clickable ? targetRef : undefined}
      {...props}
      layout={
        enforceMinSize
          ? {
              ...layout,
              minWidth:
                typeof layout?.minWidth === 'number'
                  ? Math.max(MIN_TOUCH_TARGET, layout.minWidth)
                  : (layout?.minWidth ?? MIN_TOUCH_TARGET),
              minHeight:
                typeof layout?.minHeight === 'number'
                  ? Math.max(MIN_TOUCH_TARGET, layout.minHeight)
                  : (layout?.minHeight ?? MIN_TOUCH_TARGET),
            }
          : layout
      }
      style={shownStyle}
      gestureRecognizers={disabled ? undefined : [recognizer]}
    >
      {children}
    </View>
  )
}

export const Pressable = tv ? RemotePressable : PointerPressable
