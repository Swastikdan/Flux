import { View } from 'nitro-ui-renderer'
import checkIcon from '@/assets/icons/check.svg'
import filmIcon from '@/assets/icons/film.svg'
import globeIcon from '@/assets/icons/globe.svg'
import tvIcon from '@/assets/icons/tv.svg'
import { posterUrl } from '@/remote-image'
import { gradient, rgba, useColors, useGlass } from '@/theme'
import { ArtworkImage } from '@/components/ArtworkImage'
import { useApp } from '@/state'
import { watchStatusOption } from '@/watchlist'
import { Icon } from '@/components/Icon'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function Poster({
  title,
  path,
  width,
  height,
  aspectRatio,
  radius = 8,
  progress,
  recyclingKey,
  overlay,
  online = false,
  watched = false,
}: {
  title: { id: string; name: string; posterPath: string; kind?: 'movie' | 'series' }
  /** Override the title poster, for example with an episode still. */
  path?: string | null
  width?: number
  height?: number
  aspectRatio?: number
  radius?: number
  progress?: number
  recyclingKey?: string
  overlay?: boolean
  /** Hybrid sources mark online titles with a globe. */
  online?: boolean
  watched?: boolean
}) {
  const colors = useColors()
  const glass = useGlass()
  const { watchStatusFor } = useApp()
  const watchStatus = watchStatusFor(title.id)
  const status = watchStatus ? watchStatusOption(watchStatus) : null
  const art = path ?? title.posterPath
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
      {art ? (
        <ArtworkImage
          url={posterUrl(art)}
          recyclingKey={recyclingKey ?? title.id}
          fallback={
            <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
              <Icon source={title.kind === 'series' ? tvIcon : filmIcon} size={40} color={colors.muted} />
            </View>
          }
        />
      ) : (
        <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
          <Icon source={title.kind === 'series' ? tvIcon : filmIcon} size={40} color={colors.muted} />
        </View>
      )}
      {overlay ? (
        <View
          layout={fill}
          style={{ background: gradient([rgba('#000000', 0), rgba('#000000', 0.55)]) }}
        />
      ) : null}
      {online ? (
        <View
          layout={{
            position: 'absolute',
            top: 7,
            left: 7,
            width: 30,
            height: 30,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 0.75,
          }}
          style={{ background: 'rgba(0,0,0,0.64)', borderColor: glass.border, cornerRadius: 999 }}
        >
          <Icon source={globeIcon} size={17} color="#FFFFFF" />
        </View>
      ) : null}
      {status || watched ? (
        <View
          layout={{
            position: 'absolute',
            top: 7,
            right: 7,
            width: 30,
            height: 30,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 0.75,
          }}
          style={{ background: colors.brand, borderColor: glass.border, cornerRadius: 999 }}
        >
          <Icon source={status?.icon ?? checkIcon} size={17} color={colors.onBrand} />
        </View>
      ) : null}
      {progress !== undefined && progress > 0 ? (
        <View
          layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 }}
          style={{ background: 'rgba(0,0,0,0.4)' }}
        >
          <View
            layout={{ height: 4, width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
            style={{ background: colors.brand }}
          />
        </View>
      ) : null}
    </View>
  )
}
