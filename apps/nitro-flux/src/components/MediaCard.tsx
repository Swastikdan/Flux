import { View } from 'nitro-ui-renderer'
import type { Title } from '../data/catalog'
import { useColors } from '../theme'
import { Poster } from './Poster'
import { Pressable } from './Pressable'
import { Text } from './Text'

export function MediaCard({
  title,
  width,
  progress,
  onPress,
  onLongPress,
  subtitle,
}: {
  title: Title
  width: number
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  subtitle?: string
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      layout={{ width, gap: 7 }}
      pressScale={0.96}
    >
      <Poster title={title} width={width} aspectRatio={2 / 3} progress={progress} />
      <View layout={{ gap: 1 }}>
        <Text weight="bold" fontSize={12} lineHeight={16} numberOfLines={1} color={colors.ink}>
          {title.name}
        </Text>
        <Text weight="regular" fontSize={11} lineHeight={15} numberOfLines={1} color={colors.muted}>
          {subtitle ?? `${title.year} · ${title.kind === 'series' ? 'TV Show' : 'Movie'}`}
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
}: {
  title: Title
  progress?: number
  onPress: () => void
  subtitle?: string
}) {
  const colors = useColors()
  return (
    <Pressable onPress={onPress} layout={{ width: '31.5%', gap: 6 }} pressScale={0.96}>
      <Poster title={title} aspectRatio={2 / 3} progress={progress} />
      <View layout={{ gap: 1 }}>
        <Text weight="bold" fontSize={12} lineHeight={16} numberOfLines={1} color={colors.ink}>
          {title.name}
        </Text>
        <Text weight="regular" fontSize={10.5} lineHeight={14} numberOfLines={1} color={colors.muted}>
          {subtitle ?? `${title.year}`}
        </Text>
      </View>
    </Pressable>
  )
}

export function WideCard({
  title,
  width,
  label,
  progress,
  onPress,
}: {
  title: Title
  width: number
  label?: string
  progress?: number
  onPress: () => void
}) {
  const colors = useColors()
  const height = Math.round(width * (9 / 16))
  return (
    <Pressable onPress={onPress} layout={{ width, gap: 7 }} pressScale={0.97}>
      <Poster title={title} width={width} height={height} progress={progress} overlay />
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
