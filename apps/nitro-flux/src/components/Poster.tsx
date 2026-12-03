import { Image, View } from 'nitro-ui-renderer'
import { useMemo } from 'react'
import { imageLoader, posterUrl } from '../remote-image'
import { gradient, rgba, useColors } from '../theme'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function Poster({
  title,
  width,
  height,
  aspectRatio,
  radius = 12,
  progress,
  recyclingKey,
  overlay,
}: {
  title: { id: string; name: string; posterPath: string }
  width?: number
  height?: number
  aspectRatio?: number
  radius?: number
  progress?: number
  recyclingKey?: string
  overlay?: boolean
}) {
  const colors = useColors()
  const loader = useMemo(() => imageLoader(posterUrl(title.posterPath)), [title.posterPath])
  return (
    <View
      layout={{
        width: width ?? '100%',
        height,
        aspectRatio: height ? undefined : (aspectRatio ?? 2 / 3),
        overflow: 'hidden',
      }}
      style={{ background: colors.surface, cornerRadius: radius }}
    >
      <View
        layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 14 }}
        style={{ background: gradient([rgba('#26262e', 1), rgba('#0d0d10', 1)], { x: 0, y: 0 }, { x: 1, y: 1 }) }}
      >
        <Text weight="bold" fontSize={14} lineHeight={19} textAlign="center" numberOfLines={4} color="#E8E8E8">
          {title.name}
        </Text>
      </View>
      <Image
        image={loader}
        resizeMode="cover"
        recyclingKey={recyclingKey ?? title.id}
        layout={fill}
      />
      {overlay ? (
        <View
          layout={fill}
          style={{ background: gradient([rgba('#000000', 0), rgba('#000000', 0.55)]) }}
        />
      ) : null}
      {progress !== undefined && progress > 0 ? (
        <View layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 }} style={{ background: 'rgba(0,0,0,0.5)' }}>
          <View
            layout={{ height: 4, width: `${Math.min(100, Math.max(2, progress * 100))}%` }}
            style={{ background: colors.brand }}
          />
        </View>
      ) : null}
    </View>
  )
}
