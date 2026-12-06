import {
  AnimationCurve,
  GestureRecognizerState,
  PanGestureRecognizer,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'

export function useTabSwipe<T extends string>({
  tabs,
  value,
  onChange,
  enabled = true,
  animate = true,
}: {
  tabs: readonly T[]
  value: T
  onChange: (next: T) => void
  enabled?: boolean
  animate?: boolean
}) {
  const tabsRef = useRef(tabs)
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const enabledRef = useRef(enabled)
  const suppressUntilRef = useRef(0)
  const stepRef = useRef(0)
  const contentRef = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const prevValueRef = useRef(value)

  tabsRef.current = tabs
  valueRef.current = value
  onChangeRef.current = onChange
  enabledRef.current = enabled

  const suppressSwipe = useCallback(() => {
    suppressUntilRef.current = Date.now() + 400
  }, [])

  if (prevValueRef.current !== value) {
    const prevIndex = tabs.indexOf(prevValueRef.current)
    const nextIndex = tabs.indexOf(value)
    if (prevIndex >= 0 && nextIndex >= 0 && prevIndex !== nextIndex) {
      stepRef.current = nextIndex > prevIndex ? 1 : -1
    }
    prevValueRef.current = value
  }

  useLayoutEffect(() => {
    if (!animate) {
      stepRef.current = 0
      return
    }
    const node = contentRef.current
    const step = stepRef.current
    stepRef.current = 0
    if (!node || step === 0) return

    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
    node.setTranslation(step * 18, 0, 0)
    node.opacity = 0.25
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, 0, 0)
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
  }, [animate, value])

  const gestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      if (!enabledRef.current || Date.now() < suppressUntilRef.current) return false
      const list = tabsRef.current
      if (list.length < 2) return false
      const index = list.indexOf(valueRef.current)
      if (index < 0) return false

      const velocity = recognizer.velocity(view)
      const translation = recognizer.translation(view)
      const dx = Math.abs(translation.x) > 4 ? translation.x : velocity.x
      const dy = Math.abs(translation.y) > 4 ? translation.y : velocity.y
      if (Math.abs(dx) <= Math.abs(dy) * 1.25) return false
      if (Math.abs(velocity.x) <= 55 && Math.abs(translation.x) <= 10) return false

      return dx < 0 ? index < list.length - 1 : index > 0
    }

    pan.onPan = (recognizer, view) => {
      if (recognizer.state !== GestureRecognizerState.Ended) return
      if (!enabledRef.current || Date.now() < suppressUntilRef.current) return
      const { x, y } = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      if (Math.abs(x) < 42 && Math.abs(velocity.x) < 420) return
      if (Math.abs(x) < Math.abs(y) * 1.1 && Math.abs(velocity.x) < 420) return

      const list = tabsRef.current
      const index = list.indexOf(valueRef.current)
      if (index < 0) return

      const direction = x !== 0 ? x : velocity.x
      const step = direction < 0 ? 1 : -1
      const next = list[index + step]
      if (next !== undefined) onChangeRef.current(next)
    }

    return [pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of gestures) gesture.dispose()
    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
  }, [gestures])

  return { gestures, contentRef, suppressSwipe }
}
