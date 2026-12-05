import { View, type ViewRef } from 'nitro-ui-renderer'
import type { ReactNode } from 'react'
import checkIcon from '../assets/icons/check.svg'
import { alphaColor, useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export type MenuAnchor = { x: number; y: number; width: number; height: number }

/** Reads a trigger's window frame so a menu can open directly under it. */
export function anchorOf(node: ViewRef | null): MenuAnchor | null {
  return node ? node.getFrameInWindow() : null
}

/** A popover under its trigger, dismissed by tapping outside, like the mobile app's menus. */
export function FloatingMenu({
  anchor,
  align = 'start',
  width,
  onClose,
  children,
}: {
  anchor: MenuAnchor
  align?: 'start' | 'end'
  width: number
  onClose: () => void
  children: ReactNode
}) {
  const colors = useColors()
  const left = align === 'start' ? anchor.x : anchor.x + anchor.width - width
  return (
    <View layout={fill}>
      <Pressable onPress={onClose} layout={fill} />
      <View
        layout={{ position: 'absolute', top: anchor.y + anchor.height + 6, left: Math.max(12, left), width, paddingVertical: 6 }}
        style={{ background: colors.elevated, cornerRadius: 14 }}
      >
        {children}
      </View>
    </View>
  )
}

export function FloatingMenuItem({
  label,
  icon,
  selected = false,
  onPress,
}: {
  label: string
  icon?: Parameters<typeof Icon>[0]['source']
  selected?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 }}
      style={{ background: selected ? alphaColor(colors.ink, 0.08) : 'transparent' }}
    >
      {icon ? <Icon source={icon} size={18} color={colors.ink} /> : null}
      <Text weight={selected ? 'bold' : 'medium'} fontSize={14} color={colors.ink} layout={{ flex: 1 }}>{label}</Text>
      {selected ? <Icon source={checkIcon} size={16} color={colors.ink} /> : null}
    </Pressable>
  )
}
