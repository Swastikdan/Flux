import { desktop } from '@/desktop'
import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { useColors } from '@/theme'
import { Button, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Text } from '@/components/Text'

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon?: ImageLoader
  title: string
  message?: string
  action?: { label: string; onPress: () => void; primary?: boolean }
}) {
  const colors = useColors()
  return (
    <View
      layout={{
        flex: desktop ? 0 : 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: desktop ? 24 : 32,
        paddingVertical: desktop ? 64 : 40,
        gap: desktop ? 10 : 8,
      }}
    >
      {icon ? (
        <View
          layout={{
            width: desktop ? 52 : 64,
            height: desktop ? 52 : 64,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: desktop ? 4 : 8,
          }}
          style={{ background: colors.surface, cornerRadius: 999 }}
        >
          <Icon source={icon} size={desktop ? 22 : 28} color={colors.muted} />
        </View>
      ) : null}
      <Text
        weight="bold"
        fontSize={desktop ? 20 : 24}
        lineHeight={desktop ? 26 : 30}
        textAlign="center"
        color={colors.ink}
      >
        {title}
      </Text>
      {message ? (
        <Text
          weight="regular"
          fontSize={desktop ? 13.5 : 14}
          lineHeight={desktop ? 20 : 21}
          textAlign="center"
          color={colors.muted}
          layout={desktop ? { maxWidth: 380 } : undefined}
        >
          {message}
        </Text>
      ) : null}
      {action ? (
        <View layout={desktop ? { marginTop: 10 } : { marginTop: 16, minWidth: 170 }}>
          {desktop ? (
            <Button
              size="compact"
              variant={action.primary === false ? 'outline' : 'tonal'}
              label={action.label}
              onPress={action.onPress}
            />
          ) : action.primary === false ? (
            <SecondaryButton label={action.label} onPress={action.onPress} />
          ) : (
            <PrimaryButton label={action.label} onPress={action.onPress} />
          )}
        </View>
      ) : null}
    </View>
  )
}
