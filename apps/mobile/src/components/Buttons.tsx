import { desktop } from '@/desktop'
import arrowLeft from '@/assets/icons/arrow-left.svg'
import { metrics } from '@/layout-metrics'
import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import type { ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import type { HapticStyle } from '@/haptics'
import { alphaColor, useColors } from '@/theme'

export type ButtonProps = {
  label: string
  onPress: () => void
  icon?: ImageLoader
  disabled?: boolean
  full?: boolean
  haptic?: HapticStyle
  variant?: 'primary' | 'tonal' | 'outline' | 'ghost'
  size?: 'regular' | 'compact' | 'large'
  joined?: boolean
  background?: string
  color?: string
  progress?: number
  pressScale?: number
}

export function ButtonGroup({ children }: { children: ReactNode }) {
  return (
    <View
      layout={{ flexDirection: 'row', gap: 4, overflow: 'hidden' }}
      style={{ cornerRadius: 999 }}
    >
      {children}
    </View>
  )
}

/**
 * The actions that finish a form, dialog or card, main action first. Phones stack them full width.
 * Desktop lines them up on the right, with the main action last.
 */
export function ActionBar({ children }: { children: ReactNode }) {
  if (!desktop) return <>{children}</>
  return (
    <View layout={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }}>{children}</View>
  )
}

export function Button({
  label,
  onPress,
  icon,
  disabled = false,
  full = false,
  haptic = 'light',
  variant = 'primary',
  size = 'regular',
  joined = false,
  background,
  color,
  progress,
  pressScale = joined ? 0.99 : 0.97,
}: ButtonProps) {
  const colors = useColors()
  const compact = size === 'compact'
  const large = desktop && size === 'large'
  const outlined = variant === 'outline'
  const ink = color ?? (variant === 'primary' ? colors.onBrand : colors.onTonal)
  const fill = variant === 'primary' ? colors.brand : variant === 'ghost' ? undefined : colors.tonal
  return (
    <Pressable
      onPress={onPress}
      haptic={haptic}
      disabled={disabled}
      pressScale={pressScale}
      layout={{
        minHeight: desktop ? (large ? 44 : compact ? 34 : 38) : compact ? 48 : 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 9,
        paddingHorizontal: compact ? 16 : large ? 22 : joined || desktop ? 18 : 24,
        flex: joined && full ? 1 : undefined,
        // A pointer doesn't need an edge-to-edge target.
        alignSelf: !joined && full ? (desktop ? 'flex-start' : 'stretch') : undefined,
        borderWidth: outlined ? metrics.hairline : undefined,
      }}
      style={{
        background: background ?? fill,
        borderColor: outlined ? colors.line : undefined,
        cornerRadius: joined ? 10 : 999,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {icon ? <Icon source={icon} size={compact ? 18 : 19} color={ink} /> : null}
      {progress !== undefined ? (
        <View
          layout={{ width: 40, height: 6, overflow: 'hidden' }}
          style={{ background: alphaColor(ink, 0.25), cornerRadius: 999 }}
        >
          <View
            layout={{ height: 6, width: `${Math.max(0, Math.min(1, progress)) * 100}%` }}
            style={{ background: ink, cornerRadius: 999 }}
          />
        </View>
      ) : null}
      <Text
        weight="bold"
        fontSize={desktop ? (large ? 14.5 : 13) : compact ? 14 : 15}
        color={ink}
        numberOfLines={joined ? 1 : undefined}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function PrimaryButton(props: Omit<ButtonProps, 'variant'>) {
  return <Button full {...props} />
}

export function SecondaryButton({
  outlined = !desktop,
  ...props
}: Omit<ButtonProps, 'variant'> & { outlined?: boolean }) {
  return (
    <Button
      variant={outlined ? 'outline' : 'tonal'}
      size={desktop ? 'regular' : 'compact'}
      full={desktop}
      {...props}
    />
  )
}

export function BackButton({ onPress }: { onPress: () => void }) {
  const colors = useColors()
  return (
    <CircleButton
      icon={arrowLeft}
      onPress={onPress}
      size={48}
      iconSize={22}
      background={colors.tonal}
      color={colors.ink}
      border={colors.line}
    />
  )
}

export function CircleButton({
  icon,
  onPress,
  size = 48,
  joined = false,
  iconSize = 20,
  background,
  color,
  border,
  disabled = false,
  haptic = 'light',
}: {
  icon: ImageLoader
  onPress: () => void
  joined?: boolean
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
      pressScale={joined ? 0.985 : 0.92}
      layout={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: border ? metrics.hairline : undefined,
      }}
      style={{
        background: background ?? colors.surface,
        cornerRadius: joined ? 10 : 999,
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
        paddingHorizontal: desktop ? 12 : 15,
        paddingVertical: desktop ? 5 : 8,
        minHeight: desktop ? 28 : 40,
        justifyContent: 'center',
        borderWidth: outlined ? metrics.hairline : undefined,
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

export { SwipeTabBar as SegmentedControl } from '@/components/SwipeTabs'
