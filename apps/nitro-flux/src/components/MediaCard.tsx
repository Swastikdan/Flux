import { View } from 'nitro-ui-renderer'
import { type Title } from '@/data/catalog'
import { backdropUrl, posterUrl, warmArtwork } from '@/remote-image'
import { useColors } from '@/theme'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

export function warmTitleArt(title: Title) {
  const artwork = title.backdropPath || title.posterPath
  if (artwork) void warmArtwork(title.backdropPath ? backdropUrl(artwork) : posterUrl(artwork)).catch(() => {})
  if (title.posterPath) void warmArtwork(posterUrl(title.posterPath)).catch(() => {})
  if (title.logoPath) void warmArtwork(posterUrl(title.logoPath, 'w500')).catch(() => {})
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
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => warmTitleArt(title)}
      onLongPress={onLongPress}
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
      <View layout={{ gap: 1 }}>
        <Text weight="bold" fontSize={12} lineHeight={16} numberOfLines={1} color={colors.ink}>
          {title.name}
        </Text>
        <Text weight="regular" fontSize={11} lineHeight={15} numberOfLines={1} color={colors.muted}>
          {subtitle ?? [title.year ? String(title.year) : '', title.kind === 'series' ? 'TV Show' : 'Movie'].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  )
}

export function GridCard({
  title,
  progress,
  onPress,
  subtitle,
  online,
  watched,
  width = '48.3%',
}: {
  title: Title
  progress?: number
  onPress: () => void
  subtitle?: string
  online?: boolean
  watched?: boolean
  width?: `${number}%`
}) {
  const colors = useColors()
  return (
    <Pressable onPress={onPress} onPressIn={() => warmTitleArt(title)} layout={{ width, gap: 6 }} pressScale={0.96}>
      <Poster title={title} aspectRatio={2 / 3} progress={progress} online={online} watched={watched} />
      <View layout={{ gap: 1 }}>
        <Text weight="bold" fontSize={12} lineHeight={16} numberOfLines={1} color={colors.ink}>
          {title.name}
        </Text>
        <Text weight="regular" fontSize={10.5} lineHeight={14} numberOfLines={1} color={colors.muted}>
          {subtitle ?? (title.year ? String(title.year) : '')}
        </Text>
      </View>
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
  episode,
  online,
  watched,
}: {
  title: Title
  width: number
  label?: string
  progress?: number
  onPress: () => void
  /** Episode titles use a still; continue cards use the title backdrop. */
  episode?: { stillPath: string }
  online?: boolean
  watched?: boolean
}) {
  const colors = useColors()
  const height = Math.round(width * (9 / 16))
  const path = episode?.stillPath ?? title.backdropPath ?? title.posterPath
  return (
    <Pressable onPress={onPress} onPressIn={() => warmTitleArt(title)} layout={{ width, gap: 6 }} pressScale={0.97}>
      <Poster
        title={title}
        path={path}
        width={width}
        height={height}
        progress={progress}
        online={online}
        watched={watched}
      />
      <View layout={{ gap: 1 }}>
        <Text weight="bold" fontSize={13} lineHeight={17} numberOfLines={1} color={colors.ink}>
          {title.name}
        </Text>
        <Text weight="regular" fontSize={11} lineHeight={15} numberOfLines={1} color={colors.muted}>
          {label ?? `${title.year} · ${title.genres[0] ?? ''}`}
        </Text>
      </View>
    </Pressable>
  )
}
