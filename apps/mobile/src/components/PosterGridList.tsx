import { desktop } from '@/desktop'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { Poster } from '@/components/Poster'
import { ProgressChip } from '@/components/ProgressRing'
import { useColors } from '@/theme'
import { usePosterGrid, useViewSize } from '@/responsive'
import { desktopGap, desktopGutter, metrics, wideCardHeight } from '@/layout-metrics'
import {
  List,
  View,
  ListDataSource,
  type ScrollEvent,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { Title } from '@/data/catalog'
import { ContinueCard, type RailItem } from '@/components/CatalogRow'
import {
  CARD_TITLE_LINE_HEIGHT,
  CARD_META_LINE_HEIGHT,
  CARD_TEXT_GAP,
  GRID_GAP,
  GRID_PADDING,
  GridCard,
} from '@/components/MediaCard'
import { PullToRefresh } from '@/components/PullToRefresh'

export type PosterGridItem = {
  title: Title
  subtitle?: string
  progress?: number
  online?: boolean
  watched?: boolean
  /** Draws the title as a wide Continue Watching card when the grid is `wide`. */
  resume?: RailItem
}

type GridRowData = {
  cells: PosterGridItem[]
  cardWidth: number
  onPress: (title: Title) => void
  onLongPress?: (title: Title) => void
  onAppear?: (cells: PosterGridItem[]) => void
}

type GridRowTypes = { row: GridRowData }

const rowSpacing = desktop ? desktopGap : 14
const gutter = desktop ? desktopGutter : GRID_PADDING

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
    a.watched === b.watched &&
    a.resume?.season === b.resume?.season &&
    a.resume?.episode === b.resume?.episode &&
    a.resume?.episodeName === b.resume?.episodeName
  )
}

function GridRowView({ data }: { data: GridRowData }) {
  const { cells, cardWidth, onPress, onLongPress, onAppear } = data
  const colors = useColors()
  useEffect(() => {
    if (!onAppear) return
    // Skip metadata requests for cells recycled during a fast fling.
    const timer = setTimeout(() => onAppear(cells), 120)
    return () => clearTimeout(timer)
  }, [cells, onAppear])

  if (cardWidth === 0) {
    const cell = cells[0]!
    const {title}=cell
    return <Pressable onPress={()=>onPress(title)} onLongPress={onLongPress ? ()=>onLongPress(title):undefined}
      layout={{height:88,flexDirection:'row',marginHorizontal:gutter-12,paddingHorizontal:12,gap:16,alignItems:'center'}}
      style={{cornerRadius:metrics.groupRadius}}>
      <Poster title={title} width={48} height={72} showBadge={false}/>
      <View layout={{flex:1,gap:6}}>
        <Text fontSize={16} weight="bold" numberOfLines={1}>{title.name}</Text>
        <Text fontSize={13} color={colors.muted} numberOfLines={1}>{[title.year||'',...title.genres].filter(Boolean).join('  ·  ')}</Text>
      </View>
      {cell.progress ? <ProgressChip value={cell.progress}/> : null}
      <Text fontSize={13} color={colors.muted}>{title.kind==='series'?'TV Show':'Movie'}</Text>
    </Pressable>
  }

  return (
    <View
      layout={{
        flexDirection: 'row',
        columnGap: desktop ? desktopGap : GRID_GAP,
        paddingHorizontal: gutter,
        paddingBottom: rowSpacing,
      }}
    >
      {cells.map((cell, column) => cell.resume ? (
        <ContinueCard
          key={column}
          item={cell.resume}
          width={cardWidth}
          onPress={() => onPress(cell.title)}
          onLongPress={onLongPress ? () => onLongPress(cell.title) : undefined}
        />
      ) : (
        <GridCard
          key={column}
          title={cell.title}
          width={cardWidth}
          subtitle={cell.subtitle}
          progress={cell.progress}
          online={cell.online}
          watched={cell.watched}
          onPress={() => onPress(cell.title)}
          onLongPress={onLongPress ? () => onLongPress(cell.title) : undefined}
        />
      ))}
    </View>
  )
}

const renderers: ListRenderers<GridRowTypes> = {
  row: ({ item }) => <GridRowView data={item.data} />,
}

function createGridSource() {
  return new ListDataSource<GridRowTypes>({
    isContentEqualByType: {
      row: (before, after) =>
        before.data.cardWidth === after.data.cardWidth &&
        Boolean(before.data.onLongPress) === Boolean(after.data.onLongPress) &&
        Boolean(before.data.onAppear) === Boolean(after.data.onAppear) &&
        before.data.cells.length === after.data.cells.length &&
        before.data.cells.every((cell, index) => itemEqual(cell, after.data.cells[index])),
    },
  })
}

/** The catalog is already local. Let the native List recycle rows without
 * rebuilding an ever-growing prefix of the catalog during a scroll. */
export function PosterGridList({
  items,
  onPress,
  onLongPress,
  resetKey,
  onScroll,
  onVisibleItemsChange,
  listMode = false,
  wide = false,
  topPadding = 12,
  bottomPadding = 28,
  onRefresh,
  refreshing,
  refreshIndicatorTop = 10,
}: {
  items: PosterGridItem[]
  onPress: (title: Title) => void
  onLongPress?: (title: Title) => void
  resetKey?: string
  onScroll?: (event: ScrollEvent) => void
  onVisibleItemsChange?: (items: PosterGridItem[]) => void
  listMode?: boolean
  /** Lays out items that carry a `resume` card. */
  wide?: boolean
  topPadding?: number
  bottomPadding?: number
  onRefresh?: () => void | Promise<unknown>
  refreshing?: boolean
  refreshIndicatorTop?: number
}) {
  const { width } = useViewSize()
  const grid = usePosterGrid(wide ? 'wide' : 'poster')
  // Shelf cards leave a peek of the next one; a grid fills the row instead.
  const wideWidth = Math.floor((width - 2 * gutter + desktopGap) / grid.columns) - desktopGap
  const cardWidth = listMode ? 0 : wide ? wideWidth : grid.cardWidth
  const columns = listMode ? 1 : grid.columns
  // A new source resets native scroll position on a filter or sort change.
  const source = useMemo(createGridSource, [resetKey])
  const onPressRef = useRef(onPress)
  onPressRef.current = onPress
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress
  const onVisibleRef = useRef(onVisibleItemsChange)
  onVisibleRef.current = onVisibleItemsChange

  const handlePress = useCallback((title: Title) => onPressRef.current(title), [])
  const handleLongPress = useCallback((title: Title) => onLongPressRef.current?.(title), [])
  const handleAppear = useCallback((cells: PosterGridItem[]) => onVisibleRef.current?.(cells), [])
  const hasLongPress = Boolean(onLongPress)
  const observeRows = Boolean(onVisibleItemsChange)
  const rows = useMemo<ListItem<GridRowTypes>[]>(() => {
    const result: ListItem<GridRowTypes>[] = []
    const seen = new Set<string>()
    const height = listMode ? 88 : wide ? wideCardHeight(cardWidth) + rowSpacing :
      Math.ceil(cardWidth * 1.5) +
      CARD_TEXT_GAP +
      CARD_TITLE_LINE_HEIGHT +
      1 +
      CARD_META_LINE_HEIGHT +
      rowSpacing
    let cells: PosterGridItem[] = []
    for (const item of items) {
      const id = item.title.id
      if (seen.has(id)) continue
      seen.add(id)
      if (!cells.length) {
        result.push({
          key: id,
          type: 'row',
          height,
          data: {
            cells,
            cardWidth,
            onPress: handlePress,
            onLongPress: hasLongPress ? handleLongPress : undefined,
            onAppear: observeRows ? handleAppear : undefined,
          },
        })
      }
      cells.push(item)
      if (cells.length === columns) cells = []
    }
    return result
  }, [
    items,
    listMode,
    wide,
    columns,
    cardWidth,
    handlePress,
    handleLongPress,
    hasLongPress,
    observeRows,
    handleAppear,
  ])

  useEffect(() => {
    source.replaceData(rows)
  }, [rows, source])

  useEffect(() => () => source.release(), [source])

  const list = (
    <List
      onScroll={onScroll}
      layout={{ flex: 1 }}
      estimatedItemSize={rows[0]?.height}
      dataSource={source}
      renderers={renderers}
      contentPadding={{ top: topPadding, bottom: bottomPadding }}
      showsVerticalScrollIndicator={desktop}
    />
  )

  if (!onRefresh) return list

  return (
    <PullToRefresh onRefresh={onRefresh} refreshing={refreshing} indicatorTop={refreshIndicatorTop}>
      {list}
    </PullToRefresh>
  )
}
