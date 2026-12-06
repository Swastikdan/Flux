import { View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { triggerHaptic } from '@/haptics'
import { glass, useColors } from '@/theme'
import { Pressable } from '@/components/Pressable'

const TRAVEL = 19

export function Toggle({
  value,
  onValueChange,
  disabled = false,
}: {
  value: boolean
  onValueChange: (value: boolean) => void
  disabled?: boolean
}) {
  const colors = useColors()
  const thumbRef = useRef<ViewRef>(null)
  const animRef = useRef<Animator | null>(null)
  const mounted = useRef(false)
  const press = useMemo(() => () => {
    const next = !value
    triggerHaptic(next ? 'toggleOn' : 'toggleOff')
    onValueChange(next)
  }, [onValueChange, value])

  useLayoutEffect(() => {
    const thumb = thumbRef.current
    if (!thumb) return
    const targetX = value ? TRAVEL : 0
    if (!mounted.current) {
      mounted.current = true
      thumb.setTranslation(targetX, 0, 0)
      return
    }
    animRef.current?.stopAnimation(true)
    const animator = thumb.animateSpring(0.28, 0.72, () => {
      thumb.setTranslation(targetX, 0, 0)
    })
    animRef.current = animator
    animator.startAnimation()
  }, [value])

  useEffect(() => () => {
    animRef.current?.stopAnimation(true)
    animRef.current = null
  }, [])

  return (
    <Pressable
      onPress={press}
      disabled={disabled}
      pressScale={0.95}
      layout={{
        width: 50,
        height: 31,
        padding: 3,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
        borderWidth: 0.75,
      }}
      style={{
        background: value ? colors.brand : glass.pill,
        borderColor: value ? colors.brand : glass.border,
        cornerRadius: 999,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <View
        ref={thumbRef}
        layout={{ width: 25, height: 25 }}
        style={{
          background: value ? colors.onBrand : colors.ink,
          cornerRadius: 999,
          opacity: value ? 1 : 0.75,
        }}
      />
    </Pressable>
  )
}
