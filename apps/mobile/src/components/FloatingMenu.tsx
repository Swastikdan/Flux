import { desktop, useDesktopInteraction, ESCAPE } from '@/desktop'
import { metrics } from '@/layout-metrics'
import {
  AnimationCurve,
  ScrollView,
  ScrollViewContent,
  View,
  ViewControllerContext,
  useSafeAreaInsets,
  type ViewRef,
} from 'nitro-ui-renderer'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import type { MenuAnchor } from '@/press-anchor'
import { alphaColor, useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { DesktopOverlay } from '@/components/DesktopOverlay'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const MENU_GAP = desktop ? 6 : 8
const EDGE_MARGIN = 12
const MIN_MENU_HEIGHT = 88
const MAX_MENU_HEIGHT = 340

export type { MenuAnchor }

/** Reads a trigger's window frame so a menu can open directly under it. */
export function anchorOf(node: ViewRef | null): MenuAnchor | null {
  return node ? node.getFrameInWindow() : null
}

/** True inside a desktop dropdown, so shared rows draw as menu items there. */
export const InDropdown = createContext(false)

type FloatingMenuProps = {
  anchor: MenuAnchor
  align?: 'start' | 'end'
  width: number
  /** Optional height hint before layout measurement completes. */
  height?: number
  bottomClearance?: number
  persistentScrollBar?: boolean
  placement?: 'auto' | 'below' | 'above'
  surface?: string
  borderColor?: string
  onClose: () => void
  children: ReactNode
}

/** A viewport-aware popover anchored to its trigger that scrolls when taller than the space available. */
export function FloatingMenu(props: FloatingMenuProps) {
  const panel = <FloatingMenuPanel {...props} />
  return desktop ? <DesktopOverlay>{panel}</DesktopOverlay> : panel
}

function FloatingMenuPanel({
  anchor,
  align = 'start',
  width,
  height = 0,
  placement = 'auto',
  bottomClearance = 0,
  persistentScrollBar = false,
  surface,
  borderColor,
  onClose,
  children,
}: FloatingMenuProps) {
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const controller = useContext(ViewControllerContext)
  const [scrollY, setScrollY] = useState(0)
  const overlayRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const panelRef = useRef<ViewRef>(null)
  const [measured, setMeasured] = useState<{
    vw: number
    vh: number
    ox: number
    oy: number
    contentHeight: number
    ready: boolean
  }>(() => {
    const frame = controller?.view.getFrame()
    return {
      vw: frame?.width ?? 0,
      vh: frame?.height ?? 0,
      ox: 0,
      oy: 0,
      contentHeight: height,
      ready: false,
    }
  })

  useLayoutEffect(() => {
    let live = true
    let raf: number | null = null
    const measure = (attempt: number) => {
      if (!live) return
      const overlay = overlayRef.current?.getFrame()
      const overlayWindow = overlayRef.current?.getFrameInWindow()
      const root = controller?.view.getFrame()
      const vw = (overlay && overlay.width > 0 ? overlay.width : root?.width) ?? 0
      const vh = (overlay && overlay.height > 0 ? overlay.height : root?.height) ?? 0
      const ox = overlayWindow ? overlayWindow.x : 0
      const oy = overlayWindow ? overlayWindow.y : 0
      const contentHeight = contentRef.current?.getFrame().height ?? 0
      if ((vw <= 0 || vh <= 0 || !overlayWindow || contentHeight <= 0) && attempt < 5) {
        raf = requestAnimationFrame(() => measure(attempt + 1))
      }
      if (vw > 0 || vh > 0 || contentHeight > 0 || overlayWindow) {
        setMeasured((prev) => {
          const nextVw = vw > 0 ? vw : prev.vw
          const nextVh = vh > 0 ? vh : prev.vh
          const nextContent = contentHeight > 0 ? contentHeight : prev.contentHeight
          const nextReady = Boolean(overlayWindow) || attempt >= 2
          if (
            prev.vw === nextVw &&
            prev.vh === nextVh &&
            prev.ox === ox &&
            prev.oy === oy &&
            prev.contentHeight === nextContent &&
            prev.ready === nextReady
          ) {
            return prev
          }
          return { vw: nextVw, vh: nextVh, ox, oy, contentHeight: nextContent, ready: nextReady }
        })
      }
    }
    measure(0)
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [controller, anchor.x, anchor.y, anchor.width, anchor.height, children])

  const keyboard = useDesktopInteraction(desktop ? overlayRef : emptyRef, {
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
    if (!desktop || !measured.ready) return
    const node = panelRef.current
    if (!node) return
    node.setTranslation(0, -4, 0)
    node.opacity = 0
    const anim = node.animate(0.13, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, 0, 0)
      node.opacity = 1
    })
    anim.startAnimation()
    return () => anim.stopAnimation(true)
  }, [measured.ready])

  // Convert window-space trigger anchor into this overlay's local coordinates
  // so menus latch accurately inside sidebars, headers, and split panes.
  const localX = anchor.x - measured.ox
  const localY = anchor.y - measured.oy
  const vw = measured.vw > 0 ? measured.vw : 390
  const vh = measured.vh > 0 ? measured.vh : 844
  const topLimit = Math.max(insets.top + 8, EDGE_MARGIN)
  const bottomLimit = Math.max(
    topLimit + MIN_MENU_HEIGHT,
    vh - Math.max(insets.bottom + 8, EDGE_MARGIN) - bottomClearance,
  )
  const spaceBelow = Math.max(0, bottomLimit - (localY + anchor.height + MENU_GAP))
  const aboveEdge = Math.min(localY - MENU_GAP, bottomLimit)
  const spaceAbove = Math.max(0, aboveEdge - topLimit)
  const padding = (desktop ? 10 : 12) + 2 * metrics.hairline
  const needed = measured.contentHeight > 0 ? measured.contentHeight + padding : 0

  let side: 'below' | 'above'
  if (placement === 'above' || placement === 'below') {
    side = placement
  } else if (needed > 0) {
    if (spaceBelow >= needed) side = 'below'
    else if (spaceBelow >= spaceAbove) side = 'below'
    else side = 'above'
  } else {
    side = spaceBelow < 180 && spaceAbove > spaceBelow ? 'above' : 'below'
  }

  const maxAvailable = Math.max(
    MIN_MENU_HEIGHT,
    Math.min(side === 'below' ? spaceBelow : spaceAbove, MAX_MENU_HEIGHT),
  )
  const viewport = maxAvailable - padding
  const resolvedHeight = needed ? Math.min(measured.contentHeight, viewport) : undefined
  const overflow = measured.contentHeight - viewport
  const showBar = persistentScrollBar && overflow > 1
  const track = viewport - 16
  const thumb = showBar ? Math.max(22, (track * viewport) / measured.contentHeight) : 0

  const rawLeft = align === 'start' ? localX : localX + anchor.width - width
  const left = Math.max(
    EDGE_MARGIN,
    Math.min(rawLeft, Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN)),
  )
  const verticalPosition =
    side === 'below'
      ? { top: Math.max(topLimit, localY + anchor.height + MENU_GAP) }
      : { bottom: Math.max(EDGE_MARGIN, vh - aboveEdge) }

  return (
    <View ref={overlayRef} layout={fill}>
      <Pressable
        onPress={onClose}
        onLongPress={desktop ? onClose : undefined}
        cursor="default"
        layout={fill}
        pressScale={1}
        pressOpacity={1}
      />
      <View
        ref={panelRef}
        layout={{
          position: 'absolute',
          ...verticalPosition,
          left,
          width,
          maxHeight: maxAvailable,
          padding: desktop ? 5 : 6,
          overflow: 'hidden',
          borderWidth: metrics.hairline,
        }}
        style={{
          background: surface ?? (desktop ? colors.elevated : colors.surface),
          borderColor: borderColor ?? colors.line,
          cornerRadius: desktop ? 14 : 22,
          boxShadow: colors.shadows.menuShadow,
          opacity: measured.ready ? 1 : 0,
        }}
      >
        <ScrollView
          layout={{
            flex: 0,
            width: '100%',
            height: resolvedHeight,
            maxHeight: viewport,
          }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={desktop && overflow > 1}
          onScroll={showBar ? (event) => setScrollY(Math.round(event.contentOffset.y)) : undefined}
        >
          <ScrollViewContent layout={{ width: '100%' }}>
            <View
              ref={contentRef}
              layout={{ width: '100%', overflow: 'hidden', gap: desktop ? 2 : metrics.groupGap }}
              style={{ cornerRadius: desktop ? 10 : 16 }}
            >
              <InDropdown.Provider value={desktop}>{children}</InDropdown.Provider>
            </View>
          </ScrollViewContent>
        </ScrollView>
        {showBar ? (
          <View
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', right: 2, top: 14, width: 3, height: track }}
            style={{ background: colors.line, cornerRadius: 2 }}
          >
            <View
              layout={{
                height: thumb,
                top: (track - thumb) * Math.min(1, Math.max(0, scrollY / overflow)),
              }}
              style={{ background: colors.muted, cornerRadius: 2 }}
            />
          </View>
        ) : null}
      </View>
    </View>
  )
}

export function FloatingMenuItem({
  label,
  icon,
  selected = false,
  highlightOnHover = true,
  danger = false,
  background,
  value,
  children,
  onPress,
}: {
  label: string
  value?: string
  children?: ReactNode
  icon?: Parameters<typeof Icon>[0]['source']
  selected?: boolean
  highlightOnHover?: boolean
  danger?: boolean
  background?: string
  onPress: () => void
}) {
  const colors = useColors()
  const [hovered, setHovered] = useState(false)
  const itemRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  useDesktopInteraction(desktop && highlightOnHover ? itemRef : emptyRef, {
    cursor: 'pointer',
    onHoverChange: (next) => setHovered(next),
  })
  const contentColor = selected ? colors.onBrand : danger ? colors.danger : colors.ink
  const restBackground = desktop ? (hovered ? alphaColor(colors.ink, 0.08) : 'transparent') : (background ?? colors.elevated)
  return (
    <View ref={itemRef}>
      <Pressable
        onPress={onPress}
        haptic="selection"
        pressScale={desktop ? 1 : 0.985}
        layout={{
          minHeight: desktop ? 34 : 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: desktop ? 10 : 12,
          paddingHorizontal: desktop ? 10 : 14,
          paddingVertical: desktop ? 6 : 10,
        }}
        style={{
          background: selected ? (desktop ? alphaColor(colors.ink, 0.14) : colors.brand) : restBackground,
          cornerRadius: desktop ? 9 : metrics.rowRadius,
        }}
      >
        {icon ? <Icon source={icon} size={desktop ? 15 : 18} color={desktop ? (danger ? colors.danger : colors.ink) : contentColor} /> : null}
        <Text
          weight={selected ? 'bold' : 'medium'}
          fontSize={desktop ? 13 : 14}
          color={desktop ? (danger ? colors.danger : colors.ink) : contentColor}
          layout={{ flex: 1 }}
          numberOfLines={1}
        >
          {label}
        </Text>
        {value ? (
          <Text fontSize={12} color={colors.muted} numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        {children}
        {selected ? <Icon source={checkIcon} size={desktop ? 14 : 16} color={desktop ? colors.ink : contentColor} /> : null}
      </Pressable>
    </View>
  )
}
