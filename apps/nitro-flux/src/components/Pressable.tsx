import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  AnimationCurve,
  GestureRecognizerState,
  LongPressGestureRecognizer,
  View,
  type ViewProps,
} from 'nitro-ui-renderer'

type PressableProps = Omit<ViewProps, 'children' | 'gestureRecognizers'> & {
  children?: ReactNode
  onPress?: () => void
  onPressIn?: () => void
  onLongPress?: () => void
  disabled?: boolean
  pressScale?: number
}

export function Pressable({
  children,
  onPress,
  onPressIn,
  onLongPress,
  disabled = false,
  pressScale = 0.97,
  ...props
}: PressableProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longFired = useRef(false)

  const recognizer = useMemo(() => {
    const gesture = new LongPressGestureRecognizer()
    gesture.minimumPressDuration = 0
    gesture.onLongPress = ({ state }, view) => {
      if (disabled) return
      if (state === GestureRecognizerState.Began) {
        onPressIn?.()
        longFired.current = false
        const shrink = view.animate(0.12, AnimationCurve.EaseOut, () => {
          view.setScale(pressScale, pressScale, pressScale)
        })
        shrink.startAnimation()
        if (onLongPress) {
          timer.current = setTimeout(() => {
            longFired.current = true
            onLongPress()
          }, 520)
        }
        return
      }
      if (state !== GestureRecognizerState.Ended && state !== GestureRecognizerState.Cancelled) return
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      const restore = view.animate(0.16, AnimationCurve.EaseOut, () => {
        view.setScale(1, 1, 1)
      })
      restore.startAnimation()
      if (state === GestureRecognizerState.Ended && !longFired.current) onPress?.()
      longFired.current = false
    }
    return gesture
  }, [disabled, onLongPress, onPress, onPressIn, pressScale])

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  return (
    <View {...props} gestureRecognizers={disabled ? undefined : [recognizer]}>
      {children}
    </View>
  )
}
