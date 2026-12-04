import {
  List,
  View,
  createListDataSource,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useState } from 'react'
import chevronRight from '../assets/icons/chevron-right.svg'
import playIcon from '../assets/icons/play.svg'
import type { Episode, Title } from '../data/catalog'
import { useColors } from '../theme'
import { Icon } from './Icon'
import { MediaCard, WideCard } from './MediaCard'
import { Pressable } from './Pressable'
import { Text } from './Text'

export type RailItem = {
  title: Title
  label?: string
  progress?: number
  action?: 'open' | 'play'
  season?: number
  episode?: number
  episodeInfo?: Episode
}

type CellItem = RailItem & { onPress: () => void }

type RowTypes = {
  poster: CellItem
  wide: CellItem
  continue: CellItem
}

function PosterCell({ item }: { item: CellItem }) {
  return (
    <View layout={{ paddingRight: 12 }}>
      <MediaCard
        title={item.title}
        width={150}
        progress={item.progress}
        subtitle={item.label}
        online={item.title.source === 'online'}
        onPress={item.onPress}
      />
    </View>
  )
}

function WideCell({ item }: { item: CellItem }) {
  return (
    <View layout={{ paddingRight: 12 }}>
      <WideCard
        title={item.title}
        width={248}
        label={item.label}
        progress={item.progress}
        online={item.title.source === 'online'}
        onPress={item.onPress}
      />
    </View>
  )
}

function ContinueCell({ item }: { item: CellItem }) {
  return (
    <View layout={{ paddingRight: 12 }}>
      <WideCard
        title={item.title}
        width={248}
        label={item.label}
        progress={item.progress}
        episode={item.episodeInfo ? { stillPath: item.episodeInfo.stillPath } : undefined}
        onPress={item.onPress}
      />
    </View>
  )
}

const renderers: ListRenderers<RowTypes> = {
  poster: ({ item }) => <PosterCell item={item.data} />,
  wide: ({ item }) => <WideCell item={item.data} />,
  continue: ({ item }) => <ContinueCell item={item.data} />,
}

const equal = (before: { data: CellItem }, after: { data: CellItem }) =>
  before.data.title.id === after.data.title.id &&
  before.data.progress === after.data.progress &&
  before.data.label === after.data.label &&
  before.data.episodeInfo?.id === after.data.episodeInfo?.id

function createSource() {
  return createListDataSource<RowTypes>({
    isContentEqualByType: { poster: equal, wide: equal, continue: equal },
  })
}

export function CatalogRow({
  title,
  items,
  variant = 'poster',
  onOpen,
  onPlay,
  onSeeAll,
  continueWatching = false,
}: {
  title: string
  items: RailItem[]
  variant?: 'poster' | 'wide' | 'continue'
  onOpen: (title: Title) => void
  onPlay?: (title: Title, season?: number, episode?: number) => void
  onSeeAll?: () => void
  continueWatching?: boolean
}) {
  const colors = useColors()
  const [source] = useState(createSource)
  const key = `${variant}:${items.map((item) => `${item.title.id}:${item.label ?? ''}:${item.progress ?? ''}:${item.action ?? 'open'}:${item.season ?? ''}:${item.episode ?? ''}`).join('|')}`

  const data = useMemo<ListItem<RowTypes>[]>(() => items.map((item) => ({
    key: `${variant}-${item.title.id}-${item.label ?? ''}`,
    type: variant,
    data: {
      ...item,
      onPress: () => {
        if (item.action === 'play' && onPlay) onPlay(item.title, item.season, item.episode)
        else onOpen(item.title)
      },
    },
  })), [key, variant, onOpen, onPlay])

  useEffect(() => {
    source.replaceData(data)
  }, [data, source])

  useEffect(() => () => source.release(), [source])

  const height = variant === 'poster' ? 279 : 188

  return (
    <View layout={{ marginBottom: 24, gap: 6 }}>
      <Pressable
        onPress={() => onSeeAll?.()}
        disabled={!onSeeAll}
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          alignSelf: 'flex-start',
          paddingHorizontal: 20,
          minHeight: 24,
          marginBottom: 4,
        }}
      >
        {continueWatching ? (
          <View
            layout={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.brand, cornerRadius: 999 }}
          >
            <Icon source={playIcon} size={12} color={colors.onBrand} />
          </View>
        ) : null}
        <Text weight="bold" fontSize={16} color={colors.ink}>{title}</Text>
        {onSeeAll ? <Icon source={chevronRight} size={16} color={colors.ink} /> : null}
      </Pressable>
      <List
        horizontal
        layout={{ height, flex: 0 }}
        estimatedItemSize={variant === 'poster' ? 162 : 260}
        dataSource={source}
        renderers={renderers}
        contentPadding={{ left: 20, right: 20 }}
        showsHorizontalScrollIndicator={false}
      />
    </View>
  )
}
