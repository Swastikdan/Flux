import { Image, View } from 'nitro-ui-renderer'
import { useMemo } from 'react'
import filmIcon from '../assets/icons/film.svg'
import tvIcon from '../assets/icons/tv.svg'
import { imageLoader, posterUrl } from '../remote-image'
import { gradient, rgba, useColors } from '../theme'
import { Icon } from './Icon'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function Poster({
  title,
  width,
  height,
  aspectRatio,
  radius = 8,
  progress,
  recyclingKey,
  overlay,
}: {
  title: { id: string; name: string; posterPath: string; kind?: 'movie' | 'series' }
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
      style={{ background: colors.elevated, cornerRadius: radius }}
    >
      <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon source={title.kind === 'series' ? tvIcon : filmIcon} size={40} color={colors.muted} />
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
        <View layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1 }} style={{ background: 'rgba(0,0,0,0.4)' }}>
          <View
            layout={{ height: 1, width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
            style={{ background: colors.brand }}
          />
        </View>
      ) : null}
    </View>
  )
}
