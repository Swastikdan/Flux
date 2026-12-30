import { metrics } from '@/layout-metrics'
import {
  ScrollView,
  ScrollViewContent,
  View,
  ViewControllerContext,
  useSafeAreaInsets,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import { useColors, shadows } from '@/theme'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const MENU_GAP = 8
const EDGE_MARGIN = 12
const MIN_MENU_HEIGHT = 88
const MAX_MENU_HEIGHT = 320

export type MenuAnchor = { x: number; y: number; width: number; height: number }

/** Reads a trigger's window frame so a menu can open directly under it. */
export function anchorOf(node: ViewRef | null): MenuAnchor | null {
  return node ? node.getFrameInWindow() : null
}

/** A viewport-aware popover anchored to its trigger that scrolls when taller than the space available. */
export function FloatingMenu({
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
}: {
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
}) {
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const controller = useContext(ViewControllerContext)
  const [scrollY, setScrollY] = useState(0)
  const overlayRef = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const [measured, setMeasured] = useState<{ vw: number; vh: number; contentHeight: number }>(
    () => {
      const frame = controller?.view.getFrame()
      return {
        vw: frame?.width ?? 0,
        vh: frame?.height ?? 0,
        contentHeight: height,
      }
    },
  )

  useLayoutEffect(() => {
    let live = true
    let raf: number | null = null
    const measure = (attempt: number) => {
      if (!live) return
      const overlay = overlayRef.current?.getFrame()
      const root = controller?.view.getFrame()
      const vw = (overlay && overlay.width > 0 ? overlay.width : root?.width) ?? 0
      const vh = (overlay && overlay.height > 0 ? overlay.height : root?.height) ?? 0
      const contentHeight = contentRef.current?.getFrame().height ?? 0
      if ((vw <= 0 || vh <= 0 || contentHeight <= 0) && attempt < 4) {
        raf = requestAnimationFrame(() => measure(attempt + 1))
      }
      if (vw > 0 || vh > 0 || contentHeight > 0) {
        setMeasured((prev) => {
          const nextVw = vw > 0 ? vw : prev.vw
          const nextVh = vh > 0 ? vh : prev.vh
          const nextContent = contentHeight > 0 ? contentHeight : prev.contentHeight
          if (prev.vw === nextVw && prev.vh === nextVh && prev.contentHeight === nextContent) {
            return prev
          }
          return { vw: nextVw, vh: nextVh, contentHeight: nextContent }
        })
      }
    }
    measure(0)
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [controller, anchor.x, anchor.y, anchor.width, anchor.height, children])

  const vw = measured.vw > 0 ? measured.vw : 390
  const vh = measured.vh > 0 ? measured.vh : 844
  const topLimit = Math.max(insets.top + 8, EDGE_MARGIN)
  const bottomLimit = Math.max(
    topLimit + MIN_MENU_HEIGHT,
    vh - Math.max(insets.bottom + 8, EDGE_MARGIN) - bottomClearance,
  )
  const spaceBelow = Math.max(0, bottomLimit - (anchor.y + anchor.height + MENU_GAP))
  const aboveEdge = Math.min(anchor.y - MENU_GAP, bottomLimit)
  const spaceAbove = Math.max(0, aboveEdge - topLimit)
  const padding = 12 + 2 * metrics.hairline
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
  const thumb = showBar ? Math.max(22, track * viewport / measured.contentHeight) : 0

  const rawLeft = align === 'start' ? anchor.x : anchor.x + anchor.width - width
  const left = Math.max(
    EDGE_MARGIN,
    Math.min(rawLeft, Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN)),
  )
  const verticalPosition =
    side === 'below'
      ? { top: Math.max(topLimit, anchor.y + anchor.height + MENU_GAP) }
      : { bottom: Math.max(EDGE_MARGIN, vh - aboveEdge) }

  return (
    <View ref={overlayRef} layout={fill}>
      <Pressable onPress={onClose} layout={fill} pressScale={1} pressOpacity={1} />
      <View
        layout={{
          position: 'absolute',
          ...verticalPosition,
          left,
          width,
          maxHeight: maxAvailable,
          padding: 6,
          overflow: 'hidden',
          borderWidth: metrics.hairline,
        }}
        style={{
          background: surface ?? colors.surface,
          borderColor: borderColor ?? colors.line,
          cornerRadius: 22,
          boxShadow: shadows.menuShadow,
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
          showsVerticalScrollIndicator={false}
          onScroll={showBar ? event => setScrollY(Math.round(event.contentOffset.y)) : undefined}
        >
          <ScrollViewContent layout={{ width: '100%' }}>
            <View
              ref={contentRef}
              layout={{ width: '100%', overflow: 'hidden', gap: metrics.groupGap }}
              style={{ cornerRadius: 16 }}
            >
              {children}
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
  danger = false,
  background,
  onPress,
}: {
  label: string
  icon?: Parameters<typeof Icon>[0]['source']
  selected?: boolean
  danger?: boolean
  background?: string
  onPress: () => void
}) {
  const colors = useColors()
  const contentColor = selected ? colors.onBrand : danger ? colors.danger : colors.ink
  return (
    <Pressable
      onPress={onPress}
      haptic="selection"
      pressScale={0.985}
      layout={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
      style={{
        background: selected ? colors.brand : (background ?? colors.elevated),
        cornerRadius: metrics.rowRadius,
      }}
    >
      {icon ? <Icon source={icon} size={18} color={contentColor} /> : null}
      <Text
        weight={selected ? 'bold' : 'medium'}
        fontSize={14}
        color={contentColor}
        layout={{ flex: 1 }}
        numberOfLines={1}
      >
        {label}
      </Text>
      {selected ? <Icon source={checkIcon} size={16} color={colors.onBrand} /> : null}
    </Pressable>
  )
}
