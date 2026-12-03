import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { Text } from './Text'

export function EmptyState({
  icon,
  title,
  message,
}: {
  icon?: ImageLoader
  title: string
  message: string
}) {
  const colors = useColors()
  return (
    <View layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36, paddingBottom: 48, gap: 10 }}>
      {icon ? (
        <View layout={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }} style={{ background: colors.surface, cornerRadius: 999 }}>
          <Icon source={icon} size={28} color={colors.muted} />
        </View>
      ) : null}
      <Text weight="bold" fontSize={22} lineHeight={28} textAlign="center" color={colors.ink}>{title}</Text>
      <Text weight="regular" fontSize={14} lineHeight={21} textAlign="center" color={colors.muted}>{message}</Text>
    </View>
  )
}
