import { Image } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'

export function Icon({
  source,
  size = 20,
  color,
}: {
  source: ImageLoader
  size?: number
  color: string
}) {
  return (
    <Image
      image={source}
      resizeMode="contain"
      layout={{ width: size, height: size }}
      style={{ tintColor: color }}
    />
  )
}
