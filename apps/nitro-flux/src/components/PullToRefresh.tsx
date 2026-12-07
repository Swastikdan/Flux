import {
  AnimationCurve,
  GestureRecognizerState,
  PanGestureRecognizer,
  View,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { triggerHaptic } from '@/haptics'
import { gradient, rgba, useColors, useGlass } from '@/theme'

const TRIGGER_PULL = 68
const MAX_PULL = 112
const MIN_REFRESH_MS = 480

/** Custom dual-orb Flux reloading indicator powered by native UI animations. */
export function FluxSpinner({
  active = true,
  size = 24,
  rotorRef: externalRotorRef,
}: {
  active?: boolean
  size?: number
  rotorRef?: React.RefObject<ViewRef | null>
}) {
  const internalRotorRef = useRef<ViewRef>(null)
  const rotorRef = externalRotorRef ?? internalRotorRef
  const orbARef = useRef<ViewRef>(null)
  const orbBRef = useRef<ViewRef>(null)
  const rotateAnimRef = useRef<Animator | null>(null)
  const pulseAnimARef = useRef<Animator | null>(null)
  const pulseAnimBRef = useRef<Animator | null>(null)

  useEffect(() => {
    if (!active) {
      rotateAnimRef.current?.stopAnimation(true)
      rotateAnimRef.current = null
      pulseAnimARef.current?.stopAnimation(true)
      pulseAnimARef.current = null
      pulseAnimBRef.current?.stopAnimation(true)
      pulseAnimBRef.current = null
      if (orbARef.current) {
        orbARef.current.setScale(1, 1, 1)
        orbARef.current.opacity = 1
      }
      if (orbBRef.current) {
        orbBRef.current.setScale(1, 1, 1)
        orbBRef.current.opacity = 1
      }
      return
    }

    let live = true
    let spinTimer: ReturnType<typeof setTimeout> | null = null
    let pulseTimer: ReturnType<typeof setTimeout> | null = null
    let expandedA = true

    const spin = () => {
      if (!live) return
      const rotor = rotorRef.current
      if (!rotor) return
      rotateAnimRef.current?.stopAnimation(true)
      rotor.setRotation(0)
      const anim = rotor.animate(0.72, AnimationCurve.Linear, () => {
        rotor.setRotation(360)
      })
      rotateAnimRef.current = anim
      anim.startAnimation()
      spinTimer = setTimeout(spin, 720)
    }

    const pulse = () => {
      if (!live) return
      const orbA = orbARef.current
      const orbB = orbBRef.current
      if (orbA && orbB) {
        pulseAnimARef.current?.stopAnimation(true)
        pulseAnimBRef.current?.stopAnimation(true)
        const scaleA = expandedA ? 1.16 : 0.82
        const scaleB = expandedA ? 0.82 : 1.16
        const alphaA = expandedA ? 1 : 0.72
        const alphaB = expandedA ? 0.72 : 1
        expandedA = !expandedA
        const animA = orbA.animate(0.42, AnimationCurve.EaseInOut, () => {
          orbA.setScale(scaleA, scaleA, 1)
          orbA.opacity = alphaA
        })
        const animB = orbB.animate(0.42, AnimationCurve.EaseInOut, () => {
          orbB.setScale(scaleB, scaleB, 1)
          orbB.opacity = alphaB
        })
        pulseAnimARef.current = animA
        pulseAnimBRef.current = animB
        animA.startAnimation()
        animB.startAnimation()
      }
      pulseTimer = setTimeout(pulse, 420)
    }

    spin()
    pulse()

    return () => {
      live = false
      if (spinTimer) clearTimeout(spinTimer)
      if (pulseTimer) clearTimeout(pulseTimer)
      rotateAnimRef.current?.stopAnimation(true)
      rotateAnimRef.current = null
      pulseAnimARef.current?.stopAnimation(true)
      pulseAnimARef.current = null
      pulseAnimBRef.current?.stopAnimation(true)
      pulseAnimBRef.current = null
    }
  }, [active, rotorRef])

  const orbSize = Math.max(7, Math.round(size * 0.4))
  const edge = Math.round(size * 0.08)

  return (
    <View
      ref={rotorRef}
      isUserInteractionEnabled={false}
      layout={{ width: size, height: size }}
    >
      <View
        ref={orbARef}
        layout={{ position: 'absolute', top: edge, left: edge, width: orbSize, height: orbSize }}
        style={{ background: '#2563EB', cornerRadius: 999 }}
      />
      <View
        ref={orbBRef}
        layout={{ position: 'absolute', bottom: edge, right: edge, width: orbSize, height: orbSize }}
        style={{ background: '#60A5FA', cornerRadius: 999 }}
      />
    </View>
  )
}

/**
 * Scroll-down-to-reload wrapper with rubber-band resistance and a custom
 * frosted Flux dual-orb reloading capsule. Works over both ScrollView and List.
 */
export function PullToRefresh({
  onRefresh,
  refreshing = false,
  enabled = true,
  indicatorTop = 10,
  topTint,
  capsuleColor,
  capsuleBorder,
  children,
}: {
  onRefresh: () => void | Promise<unknown>
  refreshing?: boolean
  enabled?: boolean
  indicatorTop?: number
  topTint?: string
  capsuleColor?: string
  capsuleBorder?: string
  children: ReactNode
}) {
  const colors = useColors()
  const glass = useGlass()
  const [pending, setPending] = useState(false)
  const activeRefreshing = refreshing || pending
  const activeRefreshingRef = useRef(activeRefreshing)
  activeRefreshingRef.current = activeRefreshing
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  const indicatorTopRef = useRef(indicatorTop)
  indicatorTopRef.current = indicatorTop

  const contentRef = useRef<ViewRef>(null)
  const pillRef = useRef<ViewRef>(null)
  const rotorRef = useRef<ViewRef>(null)
  const contentAnimRef = useRef<Animator | null>(null)
  const pillAnimRef = useRef<Animator | null>(null)
  const crossedThresholdRef = useRef(false)
  const draggingRef = useRef(false)
  const minTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const liveRef = useRef(true)

  useEffect(() => {
    liveRef.current = true
    return () => {
      liveRef.current = false
      if (minTimerRef.current) clearTimeout(minTimerRef.current)
      contentAnimRef.current?.stopAnimation(true)
      pillAnimRef.current?.stopAnimation(true)
    }
  }, [])

  useLayoutEffect(() => {
    if (draggingRef.current) return
    const content = contentRef.current
    const pill = pillRef.current
    const top = indicatorTopRef.current
    if (activeRefreshing) {
      if (content) {
        contentAnimRef.current?.stopAnimation(true)
        const anim = content.animateSpring(0.28, 0.84, () => {
          content.setTranslation(0, 0, 0)
        })
        contentAnimRef.current = anim
        anim.startAnimation()
      }
      if (pill) {
        pillAnimRef.current?.stopAnimation(true)
        const anim = pill.animateSpring(0.26, 0.84, () => {
          pill.setTranslation(0, top, 0)
          pill.setScale(1, 1, 1)
          pill.opacity = 1
        })
        pillAnimRef.current = anim
        anim.startAnimation()
      }
    } else {
      if (content) {
        contentAnimRef.current?.stopAnimation(true)
        const anim = content.animateSpring(0.28, 0.84, () => {
          content.setTranslation(0, 0, 0)
        })
        contentAnimRef.current = anim
        anim.startAnimation()
      }
      if (pill) {
        pillAnimRef.current?.stopAnimation(true)
        const anim = pill.animate(0.18, AnimationCurve.EaseOut, () => {
          pill.setTranslation(0, top - 16, 0)
          pill.setScale(0.84, 0.84, 1)
          pill.opacity = 0
        })
        pillAnimRef.current = anim
        anim.startAnimation()
      }
    }
  }, [activeRefreshing, indicatorTop])

  const triggerRefresh = () => {
    setPending(true)
    const startedAt = Date.now()
    let settled = false
    const done = () => {
      if (settled || !liveRef.current) return
      settled = true
      const elapsed = Date.now() - startedAt
      const remaining = Math.max(0, MIN_REFRESH_MS - elapsed)
      if (remaining === 0) {
        setPending(false)
      } else {
        if (minTimerRef.current) clearTimeout(minTimerRef.current)
        minTimerRef.current = setTimeout(() => {
          if (liveRef.current) setPending(false)
        }, remaining)
      }
    }
    try {
      const result = onRefreshRef.current()
      Promise.resolve(result).then(done, done)
    } catch {
      done()
    }
  }
  const triggerRefreshRef = useRef(triggerRefresh)
  triggerRefreshRef.current = triggerRefresh

  const gestures = useMemo(() => {
    const pan = new PanGestureRecognizer()

    const resetFromCancel = () => {
      draggingRef.current = false
      crossedThresholdRef.current = false
      const content = contentRef.current
      const pill = pillRef.current
      const top = indicatorTopRef.current
      if (content) {
        contentAnimRef.current?.stopAnimation(true)
        const anim = content.animateSpring(0.28, 0.84, () => {
          content.setTranslation(0, 0, 0)
        })
        contentAnimRef.current = anim
        anim.startAnimation()
      }
      if (pill && !activeRefreshingRef.current) {
        pillAnimRef.current?.stopAnimation(true)
        const anim = pill.animate(0.16, AnimationCurve.EaseOut, () => {
          pill.setTranslation(0, top - 16, 0)
          pill.setScale(0.84, 0.84, 1)
          pill.opacity = 0
        })
        pillAnimRef.current = anim
        anim.startAnimation()
      }
    }

    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      if (!enabledRef.current || activeRefreshingRef.current) return false
      const translation = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const hasTranslation = translation.x !== 0 || translation.y !== 0
      const dy = hasTranslation ? translation.y : velocity.y
      const dx = hasTranslation ? translation.x : velocity.x
      return dy > 0 && dy > Math.abs(dx) * 1.15
    }

    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      const top = indicatorTopRef.current
      if (state === GestureRecognizerState.Began) {
        draggingRef.current = true
        crossedThresholdRef.current = false
        contentAnimRef.current?.stopAnimation(true)
        contentAnimRef.current = null
        pillAnimRef.current?.stopAnimation(true)
        pillAnimRef.current = null
        return
      }
      if (state === GestureRecognizerState.Changed) {
        if (!draggingRef.current || !enabledRef.current) return
        const { y } = recognizer.translation(view)
        const pull = Math.max(0, Math.min(MAX_PULL, y * 0.52))
        const progress = Math.min(1, pull / TRIGGER_PULL)
        const ready = pull >= TRIGGER_PULL
        if (ready && !crossedThresholdRef.current) {
          crossedThresholdRef.current = true
          triggerHaptic('selection')
        } else if (!ready && crossedThresholdRef.current) {
          crossedThresholdRef.current = false
        }

        contentRef.current?.setTranslation(0, pull, 0)
        const pill = pillRef.current
        if (pill) {
          const pillY = top - 14 + pull * 0.42
          const scale = ready ? 1.04 : 0.84 + 0.16 * progress
          pill.setTranslation(0, pillY, 0)
          pill.setScale(scale, scale, 1)
          pill.opacity = Math.min(1, progress * 1.25)
        }
        rotorRef.current?.setRotation(progress * 210)
        return
      }
      if (state === GestureRecognizerState.Ended) {
        const { y } = recognizer.translation(view)
        const pull = Math.max(0, Math.min(MAX_PULL, y * 0.52))
        draggingRef.current = false
        crossedThresholdRef.current = false
        if (pull >= TRIGGER_PULL && enabledRef.current && !activeRefreshingRef.current) {
          triggerHaptic('light')
          triggerRefreshRef.current()
        } else {
          resetFromCancel()
        }
        return
      }
      resetFromCancel()
    }

    return [pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of gestures) gesture.dispose()
  }, [gestures])

  const pullWashColor = topTint ?? colors.surface

  return (
    <View layout={{ flex: 1, overflow: 'hidden' }} gestureRecognizers={enabled ? gestures : undefined}>
      <View
        isUserInteractionEnabled={false}
        layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: indicatorTop + MAX_PULL + 32 }}
        style={{
          background: gradient(
            [
              rgba(pullWashColor, topTint ? 1 : 0.94),
              rgba(pullWashColor, topTint ? 0.65 : 0.42),
              rgba(pullWashColor, 0),
            ],
            { x: 0, y: 0 },
            { x: 0, y: 1 },
          ),
        }}
      />
      <View ref={contentRef} layout={{ flex: 1 }}>
        {children}
      </View>
      <View
        isUserInteractionEnabled={false}
        layout={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          alignItems: 'center',
        }}
      >
        <View
          ref={pillRef}
          layout={{
            width: 46,
            height: 46,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
          }}
          style={{
            background: capsuleColor ?? colors.tonal,
            borderColor: capsuleBorder ?? colors.line,
            cornerRadius: 999,
            boxShadow: glass.pillShadow,
            opacity: activeRefreshing ? 1 : 0,
          }}
        >
          <FluxSpinner active={activeRefreshing} size={22} rotorRef={rotorRef} />
        </View>
      </View>
    </View>
  )
}
