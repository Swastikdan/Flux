import {
  List,
  View,
  createListDataSource,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Title } from '@/data/catalog'
import { GridCard } from '@/components/MediaCard'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { glass, useColors } from '@/theme'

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
  onAppear?: () => void
}

type GridFooterData = {
  remaining: number
  onLoadMore: () => void
}

type GridRowTypes = {
  row: GridRowData
  footer: GridFooterData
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

function GridRowView({ data }: { data: GridRowData }) {
  const { left, right, onPress, onAppear } = data
  const appearRef = useRef(onAppear)
  appearRef.current = onAppear
  useEffect(() => {
    if (!appearRef.current) return
    const frame = requestAnimationFrame(() => appearRef.current?.())
    return () => cancelAnimationFrame(frame)
  }, [left.title.id, Boolean(onAppear)])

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
}

function GridFooterView({ data }: { data: GridFooterData }) {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: 20, paddingBottom: 16, alignItems: 'center' }}>
      <Pressable
        onPress={data.onLoadMore}
        layout={{ paddingHorizontal: 18, minHeight: 42, justifyContent: 'center', borderWidth: 0.75 }}
        style={{ background: glass.pill, borderColor: glass.borderSoft, cornerRadius: 999 }}
      >
        <Text weight="medium" fontSize={13} color={colors.muted}>
          {`Load more (${data.remaining} remaining)`}
        </Text>
      </Pressable>
    </View>
  )
}

const renderers: ListRenderers<GridRowTypes> = {
  row: ({ item }) => <GridRowView data={item.data} />,
  footer: ({ item }) => <GridFooterView data={item.data} />,
}

function createGridSource() {
  return createListDataSource<GridRowTypes>({
    isContentEqualByType: {
      row: (before, after) =>
        itemEqual(before.data.left, after.data.left) &&
        itemEqual(before.data.right, after.data.right) &&
        Boolean(before.data.onAppear) === Boolean(after.data.onAppear),
      footer: (before, after) => before.data.remaining === after.data.remaining,
    },
  })
}

/** Recycled two-column poster grid with incremental 20-item infinite scrolling. */
export function PosterGridList({
  items,
  onPress,
  pageSize = 20,
  resetKey,
  onVisibleItemsChange,
  topPadding = 12,
  bottomPadding = 28,
}: {
  items: PosterGridItem[]
  onPress: (title: Title) => void
  pageSize?: number
  resetKey?: string
  onVisibleItemsChange?: (items: PosterGridItem[]) => void
  topPadding?: number
  bottomPadding?: number
}) {
  const [source] = useState(createGridSource)
  const onPressRef = useRef(onPress)
  onPressRef.current = onPress
  const onVisibleRef = useRef(onVisibleItemsChange)
  onVisibleRef.current = onVisibleItemsChange

  const deduped = useMemo(() => {
    const result: PosterGridItem[] = []
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.title.id)) continue
      seen.add(item.title.id)
      result.push(item)
    }
    return result
  }, [items])

  const [visibleCount, setVisibleCount] = useState(() => Math.min(pageSize, deduped.length || pageSize))
  const lastLoadedCountRef = useRef(0)

  useEffect(() => {
    lastLoadedCountRef.current = 0
    setVisibleCount(pageSize)
  }, [resetKey, pageSize])

  const clampedVisible = Math.min(visibleCount, deduped.length)
  const hasMore = clampedVisible < deduped.length
  const visibleSlice = useMemo(
    () => (hasMore ? deduped.slice(0, clampedVisible) : deduped),
    [deduped, clampedVisible, hasMore],
  )

  useEffect(() => {
    if (visibleSlice.length) onVisibleRef.current?.(visibleSlice)
  }, [visibleSlice])

  const loadMore = useCallback(() => {
    setVisibleCount((current) => {
      if (current >= deduped.length) return current
      if (lastLoadedCountRef.current === current) return current
      lastLoadedCountRef.current = current
      return Math.min(deduped.length, current + pageSize)
    })
  }, [deduped.length, pageSize])

  const rows = useMemo<ListItem<GridRowTypes>[]>(() => {
    const rowCount = Math.ceil(visibleSlice.length / 2)
    const triggerIndex = Math.max(0, rowCount - 1)
    const result: ListItem<GridRowTypes>[] = []
    for (let index = 0; index < visibleSlice.length; index += 2) {
      const rowIndex = index / 2
      const left = visibleSlice[index]!
      const right = visibleSlice[index + 1]
      result.push({
        key: left.title.id,
        type: 'row',
        data: {
          left,
          right,
          onPress: (title) => onPressRef.current(title),
          onAppear: hasMore && rowIndex >= triggerIndex ? loadMore : undefined,
        },
      })
    }
    if (hasMore) {
      result.push({
        key: 'grid-footer',
        type: 'footer',
        data: {
          remaining: deduped.length - clampedVisible,
          onLoadMore: loadMore,
        },
      })
    }
    return result
  }, [visibleSlice, hasMore, loadMore, deduped.length, clampedVisible])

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
