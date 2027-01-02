import { View } from 'nitro-ui-renderer'
import closeIcon from '@/assets/icons/close.svg'
import { ActionRow } from '@/components/ActionRow'
import { ActionBar, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Notice } from '@/components/Notice'
import { Text } from '@/components/Text'
import { desktop } from '@/desktop'
import { useColors } from '@/theme'

/** The question and two answers inside a confirming `CenterMenuModal`. */
export function ConfirmPrompt({
  message,
  error,
  label,
  icon,
  busy = false,
  onConfirm,
  onCancel,
}: {
  message: string
  error?: string
  label: string
  icon: Parameters<typeof ActionRow>[0]['icon']
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const colors = useColors()
  if (desktop)
    return (
      <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 12 }}>
        <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
          {message}
        </Text>
        {error ? <Notice message={error} tone="danger" /> : null}
        <ActionBar>
          <PrimaryButton label={label} disabled={busy} onPress={onConfirm} />
          <SecondaryButton label="Cancel" disabled={busy} onPress={onCancel} />
        </ActionBar>
      </View>
    )
  return (
    <View layout={{ paddingHorizontal: 4, gap: 6 }}>
      <Text
        weight="regular"
        fontSize={13}
        lineHeight={19}
        color={colors.muted}
        layout={{ paddingHorizontal: 10, paddingBottom: 4 }}
      >
        {message}
      </Text>
      {error ? <Notice message={error} tone="danger" /> : null}
      <ActionRow label={label} icon={icon} danger disabled={busy} onPress={onConfirm} />
      <ActionRow label="Cancel" icon={closeIcon} disabled={busy} onPress={onCancel} />
    </View>
  )
}
