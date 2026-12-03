import { Image, View } from 'nitro-ui-renderer'
import logo from '../assets/logo.svg'
import { useColors } from '../theme'
import { Text } from './Text'

export function FluxMark({ size = 24 }: { size?: number }) {
  return (
    <Image
      image={logo}
      resizeMode="contain"
      layout={{ width: size, height: size * (48 / 47) }}
    />
  )
}

export function FluxLogo({ size = 24, showText = true }: { size?: number; showText?: boolean }) {
  const colors = useColors()
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <FluxMark size={size} />
      {showText ? (
        <Text weight="black" fontSize={size * 0.95} color={colors.ink}>
          Flux
        </Text>
      ) : null}
    </View>
  )
}
