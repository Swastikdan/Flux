import { AnimationCurve, ScrollView, ScrollViewContent, View, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import closeIcon from '@/assets/icons/close.svg'
import { useDesktopInteraction, ESCAPE } from '@/desktop'
import { DesktopOverlay } from '@/components/DesktopOverlay'
import { FloatingMenu } from '@/components/FloatingMenu'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { metrics } from '@/layout-metrics'
import { pressAnchor, type MenuAnchor } from '@/press-anchor'
import { useViewSize } from '@/responsive'
import { ColorContext, useColors } from '@/theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const MENU_WIDTH = 264

/** A dropdown hanging from the control that was pressed to open it. */
export function DesktopDropdown({
  open,
  onClose,
  children,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  useLayoutEffect(() => {
    setAnchor(open ? (pressAnchor.current ?? { x: 0, y: 0, width: 0, height: 0 }) : null)
  }, [open])
  if (!open || !anchor) return null
  return (
    <FloatingMenu
      anchor={anchor}
      // A full-width row shows its value on the right, so its dropdown opens there.
      align={anchor.width > MENU_WIDTH ? 'end' : 'start'}
      width={MENU_WIDTH}
      onClose={onClose}
    >
      {children}
    </FloatingMenu>
  )
}

export function DesktopDialog({
  open,
  title,
  wide = false,
  onClose,
  children,
  footer,
}: {
  open: boolean
  title?: string
  wide?: boolean
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
}) {
  if (!open) return null
  return (
    <DesktopOverlay>
      <DialogPanel footer={footer} title={title} wide={wide} onClose={onClose}>
        {children}
      </DialogPanel>
    </DesktopOverlay>
  )
}

function DialogPanel({
  title,
  wide,
  onClose,
  children,
  footer,
}: {
  title?: string
  wide: boolean
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
}) {
  const colors = useColors()
  // The dialog has the colour of a page's cards, so its own cards and fields sit one step up.
  const raised = useMemo(
    () => ({ ...colors, surface: colors.elevated, elevated: colors.tonal, tonal: colors.hover }),
    [colors],
  )
  const { height } = useViewSize()
  const root = useRef<ViewRef>(null)
  const keyboard = useDesktopInteraction(root, {
    focusable: true,
    showsFocusRing: false,
    onKeyDown: ({ code }) => {
      if (code !== ESCAPE) return false
      onClose()
      return true
    },
  })
  useEffect(() => {
    keyboard.current?.focus()
  }, [keyboard])
  useLayoutEffect(() => {
    const node = root.current
    if (!node) return
    node.opacity = 0
    const fade = node.animate(0.12, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    fade.startAnimation()
    return () => fade.stopAnimation(true)
  }, [])
  return (
    <View ref={root} layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
      <View layout={fill} style={{ background: colors.scrim }}>
        <Pressable onPress={onClose} cursor="default" layout={fill} pressScale={1} pressOpacity={1} />
      </View>
      <View
        layout={{
          width: '100%',
          maxWidth: wide ? 560 : 400,
          padding: 12,
          borderWidth: metrics.hairline,
          overflow: 'hidden',
        }}
        style={{
          background: colors.surface,
          borderColor: colors.line,
          cornerRadius: 28,
          boxShadow: colors.shadows.menuShadow,
        }}
      >
        <View
          layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 8, paddingBottom: 12 }}
        >
          <Text weight="bold" fontSize={18} color={colors.ink} numberOfLines={2} layout={{ flex: 1 }}>
            {title ?? ''}
          </Text>
          <Pressable
            onPress={onClose}
            enforceMinSize={false}
            layout={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.elevated, cornerRadius: 999 }}
          >
            <Icon source={closeIcon} size={15} color={colors.ink} />
          </Pressable>
        </View>
        <ScrollView
          layout={{ flex: 0, maxHeight: Math.max(200, height - (footer ? 220 : 168)) }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator
        >
          <ScrollViewContent>
            <ColorContext.Provider value={raised}>{children}</ColorContext.Provider>
          </ScrollViewContent>
        </ScrollView>
        {footer ? <View layout={{ paddingTop: 12 }}>{footer}</View> : null}
      </View>
    </View>
  )
}
