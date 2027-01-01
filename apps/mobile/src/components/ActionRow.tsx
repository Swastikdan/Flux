import { useContext } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import { FloatingMenuItem, InDropdown } from '@/components/FloatingMenu'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { desktop } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { useColors } from '@/theme'

/** One action in a context menu or confirmation. */
export function ActionRow({
  label,
  icon,
  danger = false,
  active = false,
  disabled = false,
  onPress,
}: {
  label: string
  icon: Parameters<typeof Icon>[0]['source']
  danger?: boolean
  active?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const inDropdown = useContext(InDropdown)
  if (inDropdown)
    return (
      <FloatingMenuItem label={label} icon={icon} danger={danger} selected={active} onPress={onPress} />
    )
  const tint = danger ? colors.danger : colors.ink
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      disabled={disabled}
      enforceMinSize={!desktop}
      layout={{
        minHeight: desktop ? 36 : 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
      }}
      style={{
        background: active ? colors.hover : colors.elevated,
        cornerRadius: metrics.rowRadius,
      }}
    >
      <Icon source={icon} size={18} color={tint} />
      <Text
        weight={active ? 'bold' : 'medium'}
        fontSize={desktop ? 13 : 14.5}
        color={tint}
        layout={{ flex: 1 }}
        numberOfLines={1}
      >
        {label}
      </Text>
      {active ? <Icon source={checkIcon} size={16} color={colors.brand} /> : null}
    </Pressable>
  )
}
