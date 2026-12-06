import { AnimationCurve, ScrollView, ScrollViewContent, View, useSafeAreaInsets, type Animator, type ViewRef } from 'nitro-ui-renderer'
import type { Image as NativeImage } from 'nitro-ui-renderer/hybrids'
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react'
import closeIcon from '@/assets/icons/close.svg'
import { useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

/** A dark-scrim sheet anchored to the bottom edge, matching the mobile sheets. */
export function BottomSheet({
  open,
  title,
  onClose,
  scrollable = false,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  scrollable?: boolean
  children: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [visible, setVisible] = useState(open)
  const [resolvedCloseIcon, setResolvedCloseIcon] = useState<NativeImage | null>(null)
  const scrim = useRef<ViewRef>(null)
  const sheet = useRef<ViewRef>(null)
  const scrimAnim = useRef<Animator | null>(null)
  const sheetAnim = useRef<Animator | null>(null)
  const transitionId = useRef(0)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const frameHandle = useRef<number | null>(null)

  const stopAnimations = () => {
    scrimAnim.current?.stopAnimation(true)
    scrimAnim.current = null
    sheetAnim.current?.stopAnimation(true)
    sheetAnim.current = null
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    if (frameHandle.current !== null) {
      cancelAnimationFrame(frameHandle.current)
      frameHandle.current = null
    }
  }

  useEffect(() => {
    let live = true
    void closeIcon.loadImage()
      .then((image) => {
        if (live) setResolvedCloseIcon(image)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useLayoutEffect(() => {
    const token = ++transitionId.current
    stopAnimations()

    if (open && !visible) {
      setVisible(true)
      return
    }

    if (!visible) return

    const background = scrim.current
    const panel = sheet.current
    if (!background || !panel) return

    if (open) {
      let attempt = 0
      const animateIn = () => {
        if (transitionId.current !== token) return
        const height = panel.getFrame().height
        if (height <= 0 && attempt < 5) {
          attempt += 1
          frameHandle.current = requestAnimationFrame(animateIn)
          return
        }
        frameHandle.current = null
        panel.setTranslation(0, height > 0 ? height : 600, 0)
        panel.opacity = 1
        background.opacity = 0
        const nextScrim = background.animate(0.18, AnimationCurve.EaseOut, () => {
          background.opacity = 1
        })
        const nextSheet = panel.animate(0.26, AnimationCurve.EaseOut, () => {
          panel.setTranslation(0, 0, 0)
          panel.opacity = 1
        })
        scrimAnim.current = nextScrim
        sheetAnim.current = nextSheet
        nextScrim.startAnimation()
        nextSheet.startAnimation()
      }
      // The sheet mounts transparent so the first frame cannot flash at rest.
      frameHandle.current = requestAnimationFrame(animateIn)
      return
    }

    const height = panel.getFrame().height || 600
    const nextScrim = background.animate(0.16, AnimationCurve.EaseOut, () => {
      background.opacity = 0
    })
    const nextSheet = panel.animate(0.22, AnimationCurve.EaseOut, () => {
      panel.setTranslation(0, height, 0)
      panel.opacity = 0
    })
    scrimAnim.current = nextScrim
    sheetAnim.current = nextSheet
    nextScrim.startAnimation()
    nextSheet.startAnimation()
    closeTimer.current = setTimeout(() => {
      if (transitionId.current !== token) return
      closeTimer.current = null
      setVisible(false)
    }, 230)
  }, [open, visible])

  useEffect(() => () => {
    transitionId.current += 1
    stopAnimations()
  }, [])

  if (!visible) return null
  return (
    <View layout={fill}>
      <View ref={scrim} layout={fill} style={{ background: 'rgba(0,0,0,0.66)', opacity: 0 }}>
        <Pressable onPress={onClose} layout={fill} pressScale={1} pressOpacity={1} />
      </View>
      <View
        ref={sheet}
        layout={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingTop: 8,
          paddingHorizontal: 12,
          paddingBottom: Math.max(insets.bottom, 12),
          borderWidth: 0.33,
        }}
        style={{
          background: colors.elevated,
          borderColor: colors.line,
          cornerRadius: 24,
          maskedCorners: ['topLeft', 'topRight'],
          opacity: 0,
        }}
      >
        <View layout={{ width: 40, height: 4, alignSelf: 'center', marginBottom: 10 }} style={{ background: colors.hover, cornerRadius: 2 }} />
        <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 12 }}>
          <Text weight="bold" fontSize={22} color={colors.ink} layout={{ flex: 1 }}>{title}</Text>
          <Pressable
            onPress={onClose}
            haptic="light"
            layout={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.surface, cornerRadius: 999 }}
          >
            <Icon source={resolvedCloseIcon ?? closeIcon} size={22} color={colors.ink} />
          </Pressable>
        </View>
        {scrollable ? (
          <ScrollView layout={{ flex: 0, maxHeight: 520 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
            <ScrollViewContent layout={{ paddingBottom: 4 }}>{children}</ScrollViewContent>
          </ScrollView>
        ) : (
          <View layout={{ paddingBottom: 4 }}>{children}</View>
        )}
      </View>
    </View>
  )
}

export function SheetRow({
  label,
  value,
  active = false,
  role = 'button',
  onPress,
}: {
  label: string
  value?: string
  active?: boolean
  role?: 'button' | 'radio' | 'switch'
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={role === 'switch' ? (active ? 'toggleOff' : 'toggleOn') : 'selection'}
      layout={{
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 14,
      }}
      style={{
        background: active ? colors.hover : undefined,
        cornerRadius: 12,
      }}
    >
      <Text weight="medium" fontSize={15} color={colors.ink}>{label}</Text>
      {role === 'switch' ? (
        <View
          layout={{ width: 50, height: 31, padding: 3, flexDirection: 'row', alignItems: 'center', justifyContent: active ? 'flex-end' : 'flex-start' }}
          style={{ background: active ? colors.brand : colors.hover, cornerRadius: 999 }}
        >
          <View
            layout={{ width: 25, height: 25 }}
            style={{ background: active ? colors.onBrand : colors.muted, cornerRadius: 999 }}
          />
        </View>
      ) : (
        <Text weight="regular" fontSize={14} color={active ? colors.ink : colors.muted}>{active && role === 'radio' ? '✓' : value ?? ''}</Text>
      )}
    </Pressable>
  )
}
