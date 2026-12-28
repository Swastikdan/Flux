import { View } from 'nitro-ui-renderer'
import { usePosterGrid } from '@/responsive'
import { type Title } from '@/data/catalog'
import { usePreferredArtwork } from '@/artwork-preferences'
import { detailArtwork, warmArtwork } from '@/remote-image'
import { useColors } from '@/theme'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

export const CARD_TITLE_SIZE = 12
export const CARD_TITLE_LINE_HEIGHT = 16
export const CARD_META_SIZE = 10.5
export const CARD_META_LINE_HEIGHT = 14

export { GRID_PADDING, GRID_GAP } from '@/layout-metrics'

export function useGridCardWidth() {
  return usePosterGrid().cardWidth
}

export function warmTitleArt(title: Title) {
  const { url } = detailArtwork(title)
  if (url) void warmArtwork(url).catch(() => {})
}

/** The shared title/subtitle block used by every poster card in the app. */
export function CardText({ title, subtitle }: { title: string; subtitle?: string }) {
  const colors = useColors()
  return (
    <View layout={{ gap: 1 }}>
      <Text
        weight="bold"
        fontSize={CARD_TITLE_SIZE}
        lineHeight={CARD_TITLE_LINE_HEIGHT}
        numberOfLines={1}
        color={colors.ink}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          weight="regular"
          fontSize={CARD_META_SIZE}
          lineHeight={CARD_META_LINE_HEIGHT}
          numberOfLines={1}
          color={colors.muted}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  )
}

export function MediaCard({
  title,
  width,
  progress,
  onPress,
  onLongPress,
  subtitle,
  online,
  watched,
}: {
  title: Title
  width: number
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  subtitle?: string
  online?: boolean
  watched?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      haptic="light"
      layout={{ width, gap: 6 }}
      pressScale={0.96}
    >
      <Poster
        title={title}
        width={width}
        aspectRatio={2 / 3}
        progress={progress}
        online={online}
        watched={watched}
      />
      <CardText
        title={title.name}
        subtitle={
          subtitle ??
          [title.year ? String(title.year) : '', title.kind === 'series' ? 'TV Show' : 'Movie']
            .filter(Boolean)
            .join(' · ')
        }
      />
    </Pressable>
  )
}

export function GridCard({
  title,
  progress,
  onPress,
  onLongPress,
  subtitle,
  online,
  watched,
  width = '31.5%',
}: {
  title: Title
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  subtitle?: string
  online?: boolean
  watched?: boolean
  width?: number | `${number}%`
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      haptic="light"
      layout={{ width, gap: 6 }}
      pressScale={0.96}
    >
      <Poster
        title={title}
        aspectRatio={2 / 3}
        progress={progress}
        online={online}
        watched={watched}
      />
      <CardText title={title.name} subtitle={subtitle ?? (title.year ? String(title.year) : '')} />
    </Pressable>
  )
}

/** 16:9 card for Continue Watching and Next Up rows. */
export function WideCard({
  title,
  width,
  label,
  progress,
  onPress,
  onLongPress,
  episode,
  online,
  watched,
}: {
  title: Title
  width: number
  label?: string
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  /** Episode titles use a still; continue cards use the title backdrop. */
  episode?: { stillPath: string; obscured?: boolean }
  online?: boolean
  watched?: boolean
}) {
  const height = Math.round(width * (9 / 16))
  const preferred = usePreferredArtwork(title.id)
  const path =
    episode?.stillPath ??
    preferred.backdropPath ??
    title.backdropPath ??
    preferred.posterPath ??
    title.posterPath
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      haptic="light"
      layout={{ width, gap: 6 }}
      pressScale={0.97}
    >
      <Poster
        title={title}
        path={path}
        obscured={episode?.obscured}
        width={width}
        height={height}
        progress={progress}
        online={online}
        watched={watched}
      />
      <CardText title={title.name} subtitle={label ?? `${title.year} · ${title.genres[0] ?? ''}`} />
    </Pressable>
  )
}
