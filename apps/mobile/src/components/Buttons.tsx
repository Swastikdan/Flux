import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import type { HapticStyle } from '@/haptics'
import { useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

export function PrimaryButton({
  label,
  onPress,
  icon,
  disabled = false,
  full = true,
  haptic = 'light',
}: {
  label: string
  onPress: () => void
  icon?: ImageLoader
  disabled?: boolean
  full?: boolean
  haptic?: HapticStyle
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={haptic}
      disabled={disabled}
      layout={{
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 9,
        paddingHorizontal: 24,
        alignSelf: full ? 'stretch' : 'flex-start',
      }}
      style={{ background: colors.brand, cornerRadius: 999, opacity: disabled ? 0.45 : 1 }}
    >
      {icon ? <Icon source={icon} size={19} color={colors.onBrand} /> : null}
      <Text weight="bold" fontSize={15} color={colors.onBrand}>
        {label}
      </Text>
    </Pressable>
  )
}

export function SecondaryButton({
  label,
  onPress,
  icon,
  disabled = false,
  outlined = true,
  haptic = 'light',
}: {
  label: string
  onPress: () => void
  icon?: ImageLoader
  disabled?: boolean
  outlined?: boolean
  haptic?: HapticStyle
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={haptic}
      disabled={disabled}
      layout={{
        minHeight: 50,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 9,
        paddingHorizontal: 22,
        borderWidth: outlined ? 0.75 : undefined,
      }}
      style={{
        background: colors.tonal,
        borderColor: outlined ? colors.line : undefined,
        cornerRadius: 999,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {icon ? <Icon source={icon} size={19} color={colors.onTonal} /> : null}
      <Text weight="bold" fontSize={14.5} color={colors.onTonal}>
        {label}
      </Text>
    </Pressable>
  )
}

export function CircleButton({
  icon,
  onPress,
  size = 48,
  iconSize = 20,
  background,
  color,
  border,
  disabled = false,
  haptic = 'light',
}: {
  icon: ImageLoader
  onPress: () => void
  size?: number
  iconSize?: number
  background?: string
  color?: string
  border?: string
  disabled?: boolean
  haptic?: HapticStyle
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={haptic}
      disabled={disabled}
      pressScale={0.92}
      layout={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: border ? 0.75 : undefined,
      }}
      style={{
        background: background ?? colors.surface,
        cornerRadius: 999,
        borderColor: border,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Icon source={icon} size={iconSize} color={color ?? colors.ink} />
    </Pressable>
  )
}

export function Chip({
  label,
  selected = false,
  outlined = true,
  onPress,
}: {
  label: string
  selected?: boolean
  outlined?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="selection"
      pressScale={0.95}
      layout={{
        paddingHorizontal: 15,
        paddingVertical: 8,
        minHeight: 40,
        justifyContent: 'center',
        borderWidth: outlined ? 0.75 : undefined,
      }}
      style={{
        background: selected ? colors.brand : outlined ? colors.surface : colors.tonal,
        borderColor: outlined ? (selected ? colors.brand : colors.line) : undefined,
        cornerRadius: 999,
      }}
    >
      <Text
        weight={selected ? 'bold' : 'medium'}
        fontSize={13}
        color={selected ? colors.onBrand : colors.ink}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  const colors = useColors()
  return (
    <View
      layout={{ flexDirection: 'row', padding: 4, gap: 2, borderWidth: 0.75 }}
      style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 16 }}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (!active) onChange(option.value)
            }}
            haptic={active ? undefined : 'selection'}
            pressScale={0.96}
            layout={{
              flex: 1,
              minHeight: 44,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
            }}
            style={{
              background: active ? colors.elevated : undefined,
              cornerRadius: 12,
            }}
          >
            <Text
              weight={active ? 'bold' : 'medium'}
              fontSize={13}
              color={active ? colors.ink : colors.muted}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
