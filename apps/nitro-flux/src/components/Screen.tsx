import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import type { ReactNode } from 'react'
import chevronLeft from '../assets/icons/chevron-left.svg'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

export function PageHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  onBack: () => void
  right?: ReactNode
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      layout={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingTop: insets.top + 6,
        paddingHorizontal: 12,
        paddingBottom: 10,
        gap: 4,
      }}
      style={{ background: colors.canvas }}
    >
      <Pressable
        onPress={onBack}
        layout={{ width: 44, height: 52, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon source={chevronLeft} size={26} color={colors.ink} />
      </Pressable>
      <View layout={{ flex: 1, paddingTop: 4, gap: 2 }}>
        <Text weight="black" fontSize={30} lineHeight={34} numberOfLines={1} color={colors.ink}>
          {title}
        </Text>
        {subtitle ? (
          <Text weight="regular" fontSize={13} numberOfLines={2} color={colors.muted}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8 }}>{right}</View> : null}
    </View>
  )
}

export function TabHeader({
  title,
  subtitle,
  right,
  compact = false,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
  compact?: boolean
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      layout={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        paddingTop: insets.top + (compact ? 8 : 18),
        paddingHorizontal: 20,
        paddingBottom: compact ? 6 : 12,
        gap: 12,
      }}
    >
      <View layout={{ flex: 1, gap: 3 }}>
        <Text weight="black" fontSize={34} lineHeight={38} color={colors.ink}>
          {title}
        </Text>
        {subtitle ? (
          <Text weight="regular" fontSize={13} color={colors.muted} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  )
}
