import {
  List,
  View,
  createListDataSource,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useState } from 'react'
import type { Title } from '../data/catalog'
import { useColors } from '../theme'
import chevronRight from '../assets/icons/chevron-right.svg'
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
}

type CellItem = RailItem & { onPress: () => void }

type RowTypes = {
  poster: CellItem
  wide: CellItem
}

function PosterCell({ item }: { item: CellItem }) {
  return (
    <View layout={{ paddingRight: 12 }}>
      <MediaCard
        title={item.title}
        width={150}
        progress={item.progress}
        subtitle={item.label}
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
        onPress={item.onPress}
      />
    </View>
  )
}

const renderers: ListRenderers<RowTypes> = {
  poster: ({ item }) => <PosterCell item={item.data} />,
  wide: ({ item }) => <WideCell item={item.data} />,
}

function createSource() {
  return createListDataSource<RowTypes>({
    isContentEqualByType: {
      poster: (before, after) =>
        before.data.title.id === after.data.title.id &&
        before.data.progress === after.data.progress &&
        before.data.label === after.data.label,
      wide: (before, after) =>
        before.data.title.id === after.data.title.id &&
        before.data.progress === after.data.progress &&
        before.data.label === after.data.label,
    },
  })
}

export function CatalogRow({
  title,
  items,
  variant = 'poster',
  onOpen,
  onPlay,
  onSeeAll,
}: {
  title: string
  items: RailItem[]
  variant?: 'poster' | 'wide'
  onOpen: (title: Title) => void
  onPlay?: (title: Title, season?: number, episode?: number) => void
  onSeeAll?: () => void
}) {
  const colors = useColors()
  const [source] = useState(createSource)
  const key = `${variant}:${items.map((item) => `${item.title.id}:${item.label ?? ''}:${item.progress ?? ''}:${item.action ?? 'open'}:${item.season ?? ''}:${item.episode ?? ''}`).join('|')}`

  const data = useMemo<ListItem<RowTypes>[]>(() => items.map((item) => ({
    key: `${variant}-${item.title.id}`,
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

  const height = variant === 'wide' ? 190 : 279

  return (
    <View layout={{ marginBottom: 24, gap: 10 }}>
      <Pressable
        onPress={() => onSeeAll?.()}
        disabled={!onSeeAll}
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          alignSelf: 'flex-start',
          paddingHorizontal: 20,
          minHeight: 24,
        }}
      >
        <Text weight="bold" fontSize={16} color={colors.ink}>{title}</Text>
        {onSeeAll ? <Icon source={chevronRight} size={15} color={colors.ink} /> : null}
      </Pressable>
      <List
        horizontal
        layout={{ height, flex: 0 }}
        estimatedItemSize={variant === 'wide' ? 260 : 162}
        dataSource={source}
        renderers={renderers}
        contentPadding={{ left: 20, right: 20 }}
        showsHorizontalScrollIndicator={false}
      />
    </View>
  )
}
