import { TextInput, View, type TextInputRef } from 'nitro-ui-renderer'
import type { RefObject } from 'react'
import closeIcon from '@/assets/icons/close.svg'
import searchIcon from '@/assets/icons/search.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { desktop } from '@/desktop'
import { useColors } from '@/theme'
import { metrics } from '@/layout-metrics'

export function SearchField({
  inputRef,
  placeholder,
  onChange,
  clearable,
  compact = desktop,
  iconSize = compact ? 15 : 18,
}: {
  inputRef: RefObject<TextInputRef | null>
  placeholder: string
  onChange: (text: string) => void
  clearable: boolean
  compact?: boolean
  iconSize?: number
}) {
  const colors = useColors()
  return (
    <View
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        height: compact ? 36 : undefined,
        gap: compact ? 8 : 12,
        paddingLeft: compact ? 12 : 16,
        paddingRight: clearable ? 2 : compact ? 12 : 16,
        borderWidth: metrics.hairline,
      }}
      style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
    >
      <Icon source={searchIcon} size={iconSize} color={colors.muted} />
      <TextInput
        ref={inputRef}
        placeholder={placeholder}
        onTextChanged={(change) => onChange(change.text)}
        layout={{ height: compact ? 34 : undefined, minHeight: compact ? undefined : 52, flex: 1 }}
      />
      {clearable ? (
        <Pressable
          onPress={() => {
            inputRef.current?.setText('')
            onChange('')
          }}
          enforceMinSize={!compact}
          haptic="light"
          layout={{ alignItems: 'center', justifyContent: 'center' }}
        >
          <View
            layout={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.hover, cornerRadius: 999 }}
          >
            <Icon source={closeIcon} size={15} color={colors.muted} />
          </View>
        </Pressable>
      ) : null}
    </View>
  )
}
