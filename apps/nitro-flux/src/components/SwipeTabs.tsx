import {
  AnimationCurve,
  GestureRecognizerState,
  PanGestureRecognizer,
  View,
  useRootContext,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { triggerHaptic } from '@/haptics'
import { alphaColor, useColors, useGlass } from '@/theme'

export type SwipeTabOption<T extends string> = {
  value: T
  label: string
}

/**
 * Horizontal pan gesture recognizer for switching between peer tabs, with live
 * finger tracking on `contentRef` and directional transition animations.
 */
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
  const animateRef = useRef(animate)
  const suppressUntilRef = useRef(0)
  const stepRef = useRef(0)
  const lastStepRef = useRef(0)
  const contentRef = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const prevValueRef = useRef(value)
  const dragOffsetRef = useRef(0)

  tabsRef.current = tabs
  valueRef.current = value
  onChangeRef.current = onChange
  enabledRef.current = enabled
  animateRef.current = animate

  const suppressSwipe = useCallback(() => {
    suppressUntilRef.current = Date.now() + 400
  }, [])

  if (prevValueRef.current !== value) {
    const prevIndex = tabs.indexOf(prevValueRef.current)
    const nextIndex = tabs.indexOf(value)
    if (prevIndex >= 0 && nextIndex >= 0 && prevIndex !== nextIndex) {
      const direction = nextIndex > prevIndex ? 1 : -1
      stepRef.current = direction
      lastStepRef.current = direction
    }
    prevValueRef.current = value
  }

  useLayoutEffect(() => {
    const step = stepRef.current
    stepRef.current = 0
    dragOffsetRef.current = 0
    if (!animate) return
    const node = contentRef.current
    if (!node || step === 0) return

    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
    node.setTranslation(step * 24, 0, 0)
    node.opacity = 0.35
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, 0, 0)
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
  }, [animate, value])

  const gestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    const settleBack = () => {
      const node = contentRef.current
      if (!node || Math.abs(dragOffsetRef.current) < 0.5) {
        dragOffsetRef.current = 0
        return
      }
      dragOffsetRef.current = 0
      animatorRef.current?.stopAnimation(true)
      const animator = node.animateSpring(0.24, 0.84, () => {
        node.setTranslation(0, 0, 0)
      })
      animatorRef.current = animator
      animator.startAnimation()
    }

    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      if (!enabledRef.current || Date.now() < suppressUntilRef.current) return false
      const list = tabsRef.current
      if (list.length < 2) return false
      const index = list.indexOf(valueRef.current)
      if (index < 0) return false

      const translation = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const absTx = Math.abs(translation.x)
      const absTy = Math.abs(translation.y)
      const hasTranslation = absTx > 0 || absTy > 0
      const dominantX = hasTranslation ? absTx : Math.abs(velocity.x)
      const dominantY = hasTranslation ? absTy : Math.abs(velocity.y)
      if (dominantX <= dominantY * 1.15) return false

      const direction = translation.x !== 0 ? translation.x : velocity.x
      if (direction === 0) return false
      return direction < 0 ? index < list.length - 1 : index > 0
    }

    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      if (state === GestureRecognizerState.Began) {
        animatorRef.current?.stopAnimation(true)
        animatorRef.current = null
        dragOffsetRef.current = 0
        return
      }
      if (state === GestureRecognizerState.Changed) {
        if (!enabledRef.current || !animateRef.current) return
        const node = contentRef.current
        if (!node) return
        const { x } = recognizer.translation(view)
        const offset = Math.max(-52, Math.min(52, x * 0.28))
        dragOffsetRef.current = offset
        node.setTranslation(offset, 0, 0)
        return
      }
      if (state !== GestureRecognizerState.Ended) {
        settleBack()
        return
      }
      if (!enabledRef.current || Date.now() < suppressUntilRef.current) {
        settleBack()
        return
      }
      const { x, y } = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const absX = Math.abs(x)
      const absY = Math.abs(y)
      const absVx = Math.abs(velocity.x)
      if ((absX < 34 && absVx < 300) || (absX < absY * 0.85 && absVx < 360)) {
        settleBack()
        return
      }

      const list = tabsRef.current
      const index = list.indexOf(valueRef.current)
      if (index < 0) {
        settleBack()
        return
      }

      const direction = x !== 0 ? x : velocity.x
      const step = direction < 0 ? 1 : -1
      const next = list[index + step]
      if (next !== undefined) {
        dragOffsetRef.current = 0
        onChangeRef.current(next)
      } else {
        settleBack()
      }
    }

    return [pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of gestures) gesture.dispose()
    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
  }, [gestures])

  return { gestures, contentRef, suppressSwipe, lastDirection: lastStepRef.current }
}

/** Unified real tab strip with a spring-sliding active pill indicator. */
export function SwipeTabBar<T extends string>({
  options,
  value,
  onChange,
  variant = 'surface',
}: {
  options: readonly SwipeTabOption<T>[]
  value: T
  onChange: (next: T) => void
  variant?: 'surface' | 'glass'
}) {
  const colors = useColors()
  const glass = useGlass()
  const controller = useRootContext()
  const trackRef = useRef<ViewRef>(null)
  const pillRef = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const positionedRef = useRef(false)
  const prevCountRef = useRef(options.length)
  const activeIndex = Math.max(0, options.findIndex((option) => option.value === value))
  const count = Math.max(1, options.length)

  useLayoutEffect(() => {
    const countChanged = prevCountRef.current !== count
    prevCountRef.current = count
    const node = pillRef.current
    const track = trackRef.current
    if (!node || !track) return

    let live = true
    let raf: number | null = null
    const place = (animateMove: boolean, attempt = 0) => {
      if (!live) return
      const trackWidth = track.getFrame().width
      if (trackWidth <= 0) {
        if (attempt < 8) raf = requestAnimationFrame(() => place(animateMove, attempt + 1))
        return
      }
      const target = (activeIndex * trackWidth) / count
      const slot = node.parent
      animatorRef.current?.stopAnimation(true)
      animatorRef.current = null
      if (animateMove && !countChanged && positionedRef.current && slot) {
        const pillFrame = node.getFrameInWindow()
        const slotFrame = slot.getFrameInWindow()
        const current = pillFrame.x + (pillFrame.width - slotFrame.width) / 2 - slotFrame.x
        if (Math.abs(current - target) > 0.5) {
          node.setTranslation(current, 0, 0)
          const animator = node.animateSpring(0.28, 0.88, () => {
            node.setTranslation(target, 0, 0)
          })
          animatorRef.current = animator
          animator.startAnimation()
          return
        }
      }
      positionedRef.current = true
      node.setTranslation(target, 0, 0)
    }

    place(true)
    const subscription = controller.addOnSizeChangedListener(() => {
      place(false)
    })
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
      subscription.remove()
    }
  }, [activeIndex, count, controller])

  useEffect(() => () => {
    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
  }, [])

  const trackBg = variant === 'glass' ? glass.pill : colors.surface
  const trackBorder = variant === 'glass' ? glass.borderSoft : colors.line
  const activeBg = variant === 'glass' ? colors.brand : colors.ink
  const activeText = variant === 'glass' ? colors.onBrand : colors.canvas
  const inactiveText = variant === 'glass' ? alphaColor(colors.ink, 0.78) : colors.muted
  const slotWidth = `${100 / count}%` as `${number}%`
  const baseFontSize = count >= 4 ? 12 : 12.5

  return (
    <View
      layout={{ height: 46, flexDirection: 'row', padding: 3, borderWidth: 1 }}
      style={{ background: trackBg, borderColor: trackBorder, cornerRadius: 999 }}
    >
      <View ref={trackRef} layout={{ flex: 1, flexDirection: 'row', alignItems: 'stretch' }}>
        <View
          isUserInteractionEnabled={false}
          layout={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: slotWidth }}
        >
          <View
            ref={pillRef}
            layout={{ width: '100%', height: '100%' }}
            style={{ background: activeBg, cornerRadius: 999 }}
          />
        </View>
        {options.map((option) => {
          const active = option.value === value
          const fontSize = count >= 3 && option.label.length > 11 ? 12 : baseFontSize
          return (
            <Pressable
              key={option.value}
              onPress={() => {
                if (active) return
                triggerHaptic('selection')
                onChange(option.value)
              }}
              pressScale={0.96}
              pressOpacity={0.82}
              layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 }}
            >
              <Text
                weight={active ? 'bold' : 'medium'}
                fontSize={fontSize}
                textAlign="center"
                color={active ? activeText : inactiveText}
                numberOfLines={1}
                layout={{ width: '100%' }}
              >
                {option.label}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

/** Subtle directional fade/slide for list-backed tab panels on tab switch. */
export function TabContentTransition({
  tabKey,
  direction,
  children,
}: {
  tabKey: string
  direction: number
  children: ReactNode
}) {
  const ref = useRef<ViewRef>(null)
  const animRef = useRef<Animator | null>(null)
  const mountedKeyRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    if (mountedKeyRef.current === null) {
      mountedKeyRef.current = tabKey
      return
    }
    if (mountedKeyRef.current === tabKey) return
    mountedKeyRef.current = tabKey

    animRef.current?.stopAnimation(true)
    const offset = direction === 0 ? 0 : direction * 16
    node.setTranslation(offset, 0, 0)
    node.opacity = 0.25
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, 0, 0)
      node.opacity = 1
    })
    animRef.current = animator
    animator.startAnimation()
  }, [tabKey, direction])

  useEffect(() => () => {
    animRef.current?.stopAnimation(true)
    animRef.current = null
  }, [])

  return (
    <View ref={ref}>
      {children}
    </View>
  )
}
