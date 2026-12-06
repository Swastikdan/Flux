import { View } from 'nitro-ui-renderer'
import alertIcon from '@/assets/icons/alert-triangle.svg'
import { alphaColor, useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { Text } from '@/components/Text'

export function Notice({
  message,
  tone = 'neutral',
}: {
  message: string
  tone?: 'neutral' | 'danger'
}) {
  const colors = useColors()
  return (
    <View
      layout={{ flexDirection: 'row', gap: 10, padding: 14, alignItems: 'flex-start', borderWidth: tone === 'danger' ? 0.75 : 0 }}
      style={{
        background: colors.surface,
        borderColor: tone === 'danger' ? alphaColor(colors.danger, 0.35) : undefined,
        cornerRadius: 14,
      }}
    >
      <Icon source={alertIcon} size={17} color={tone === 'danger' ? colors.danger : colors.muted} />
      <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted} layout={{ flex: 1 }}>
        {message}
      </Text>
    </View>
  )
}
