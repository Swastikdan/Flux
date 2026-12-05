import { Image } from 'nitro-ui-renderer'
import type { Image as NativeImage, ImageLoader } from 'nitro-ui-renderer/hybrids'

export function Icon({
  source,
  size = 20,
  color,
}: {
  source: ImageLoader | NativeImage
  size?: number
  color: string
}) {
  return (
    <Image
      image={source}
      resizeMode="contain"
      decodeSize="original"
      layout={{ width: size, height: size }}
      style={{ tintColor: color }}
    />
  )
}
