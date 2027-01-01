import { Text as NativeText, type TextProps } from 'nitro-ui-renderer'
import { isMacOS } from 'nitro-ui-desktop'
import { fonts, useColors } from '@/theme'

const sizeIncrease = isMacOS() ? 1 : 0

export type AppTextProps = Omit<TextProps, 'font' | 'fontWeight' | 'iosRenderer'> & {
  weight?: 'regular' | 'medium' | 'bold' | 'black'
  tone?: 'default' | 'muted' | 'quiet'
}

export function Text({ weight = 'regular', tone = 'default', color, ...props }: AppTextProps) {
  const colors = useColors()
  const toneColor = tone === 'muted' ? colors.muted : tone === 'quiet' ? colors.quiet : colors.ink
  return (
    <NativeText
      font={fonts[weight]}
      color={color ?? toneColor}
      {...props}
      fontSize={props.fontSize == null ? undefined : props.fontSize + sizeIncrease}
      lineHeight={props.lineHeight == null ? undefined : props.lineHeight + sizeIncrease}
    />
  )
}
