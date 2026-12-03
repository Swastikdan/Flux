import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import type { ReactNode } from 'react'
import checkIcon from '../assets/icons/check.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

export function SettingsSectionLabel({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text weight="medium" fontSize={13} color={colors.muted} layout={{ marginTop: 8, marginLeft: 2 }}>
      {children}
    </Text>
  )
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  const colors = useColors()
  return (
    <View layout={{ overflow: 'hidden' }} style={{ background: colors.surface, cornerRadius: 18 }}>
      {children}
    </View>
  )
}

export function SettingsRow({
  title,
  subtitle,
  value,
  icon,
  onPress,
  right,
  selected,
  danger = false,
  last = false,
  children,
}: {
  title: string
  subtitle?: string
  value?: string
  icon?: ImageLoader
  onPress?: () => void
  right?: ReactNode
  selected?: boolean
  danger?: boolean
  last?: boolean
  children?: ReactNode
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      pressScale={0.99}
      layout={{
        minHeight: 62,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
      style={{ background: selected ? 'rgba(127,127,127,0.1)' : undefined }}
    >
      {icon ? <Icon source={icon} size={20} color={colors.muted} /> : null}
      <View layout={{ flex: 1, gap: 2 }}>
        <Text weight={selected ? 'bold' : 'medium'} fontSize={15} color={danger ? colors.danger : colors.ink}>
          {title}
        </Text>
        {subtitle ? (
          <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>{subtitle}</Text>
        ) : null}
      </View>
      {value ? (
        <Text weight="medium" fontSize={12} color={colors.muted} numberOfLines={1} layout={{ maxWidth: 140 }}>
          {value}
        </Text>
      ) : null}
      {children ?? right ?? (selected
        ? <Icon source={checkIcon} size={18} color={colors.brand} />
        : onPress
          ? <Icon source={chevronRight} size={18} color={colors.muted} />
          : null)}
      {last ? null : (
        <View
          layout={{ position: 'absolute', left: 16, right: 0, bottom: 0, height: 0.5 }}
          style={{ background: colors.line }}
        />
      )}
    </Pressable>
  )
}
