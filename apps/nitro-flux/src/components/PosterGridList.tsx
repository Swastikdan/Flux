import {
  List,
  View,
  createListDataSource,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Title } from '@/data/catalog'
import { GridCard } from '@/components/MediaCard'

export type PosterGridItem = {
  title: Title
  subtitle?: string
  progress?: number
  online?: boolean
  watched?: boolean
}

type GridRowData = {
  left: PosterGridItem
  right?: PosterGridItem
  onPress: (title: Title) => void
}

type GridRowTypes = {
  row: GridRowData
}

function itemEqual(a?: PosterGridItem, b?: PosterGridItem): boolean {
  if (!a || !b) return a === b
  return (
    a.title.id === b.title.id &&
    a.title.name === b.title.name &&
    a.title.year === b.title.year &&
    a.title.posterPath === b.title.posterPath &&
    a.title.backdropPath === b.title.backdropPath &&
    a.title.source === b.title.source &&
    a.subtitle === b.subtitle &&
    a.progress === b.progress &&
    a.online === b.online &&
    a.watched === b.watched
  )
}

const renderers: ListRenderers<GridRowTypes> = {
  row: ({ item }) => {
    const { left, right, onPress } = item.data
    return (
      <View
        layout={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          paddingHorizontal: 20,
          paddingBottom: 16,
        }}
      >
        <GridCard
          title={left.title}
          subtitle={left.subtitle}
          progress={left.progress}
          online={left.online}
          watched={left.watched}
          onPress={() => onPress(left.title)}
        />
        {right ? (
          <GridCard
            title={right.title}
            subtitle={right.subtitle}
            progress={right.progress}
            online={right.online}
            watched={right.watched}
            onPress={() => onPress(right.title)}
          />
        ) : (
          <View layout={{ width: '48.3%' }} />
        )}
      </View>
    )
  },
}

function createGridSource() {
  return createListDataSource<GridRowTypes>({
    isContentEqualByType: {
      row: (before, after) =>
        itemEqual(before.data.left, after.data.left) &&
        itemEqual(before.data.right, after.data.right),
    },
  })
}

/** Recycled two-column poster grid backed by a vertical NitroUI List. */
export function PosterGridList({
  items,
  onPress,
  topPadding = 12,
  bottomPadding = 28,
}: {
  items: PosterGridItem[]
  onPress: (title: Title) => void
  topPadding?: number
  bottomPadding?: number
}) {
  const [source] = useState(createGridSource)
  const onPressRef = useRef(onPress)
  onPressRef.current = onPress

  const rows = useMemo<ListItem<GridRowTypes>[]>(() => {
    const deduped: PosterGridItem[] = []
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.title.id)) continue
      seen.add(item.title.id)
      deduped.push(item)
    }
    const result: ListItem<GridRowTypes>[] = []
    for (let index = 0; index < deduped.length; index += 2) {
      const left = deduped[index]!
      const right = deduped[index + 1]
      result.push({
        key: left.title.id,
        type: 'row',
        data: {
          left,
          right,
          onPress: (title) => onPressRef.current(title),
        },
      })
    }
    return result
  }, [items])

  useEffect(() => {
    source.replaceData(rows)
  }, [rows, source])

  useEffect(() => () => source.release(), [source])

  return (
    <List
      layout={{ flex: 1 }}
      estimatedItemSize={284}
      dataSource={source}
      renderers={renderers}
      contentPadding={{ top: topPadding, bottom: Math.max(0, bottomPadding - 16) }}
      showsVerticalScrollIndicator={false}
    />
  )
}
