import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import type { ReactNode } from 'react'
import closeIcon from '../assets/icons/close.svg'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

/** A dark-scrim sheet anchored to the bottom edge, matching the mobile sheets. */
export function BottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  if (!open) return null
  return (
    <View layout={fill}>
      <Pressable onPress={onClose} layout={fill} pressScale={1} style={{ background: 'rgba(0,0,0,0.66)' }} />
      <View
        layout={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: -24,
          paddingTop: 8,
          paddingHorizontal: 12,
          paddingBottom: Math.max(insets.bottom, 12) + 24,
          borderWidth: 0.33,
        }}
        style={{
          background: colors.elevated,
          borderColor: colors.line,
          cornerRadius: 24,
        }}
      >
        <View layout={{ width: 40, height: 4, alignSelf: 'center', marginBottom: 10 }} style={{ background: colors.hover, cornerRadius: 2 }} />
        <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 12 }}>
          <Text weight="bold" fontSize={22} color={colors.ink} layout={{ flex: 1 }}>{title}</Text>
          <Pressable
            onPress={onClose}
            layout={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.surface, cornerRadius: 999 }}
          >
            <Icon source={closeIcon} size={22} color={colors.ink} />
          </Pressable>
        </View>
        <View layout={{ paddingBottom: 4 }}>{children}</View>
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
      layout={{
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 14,
      }}
      style={{ background: active ? colors.hover : undefined, cornerRadius: 12 }}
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
