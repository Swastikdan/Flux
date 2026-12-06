import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useMemo, useState } from 'react'
import listVideoIcon from '@/assets/icons/list-video.svg'
import { Chip } from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { PosterGridList, type PosterGridItem } from '@/components/PosterGridList'
import { PageHeader } from '@/components/Screen'
import { useTabSwipe } from '@/components/SwipeTabs'
import { getTitle, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import type { RootStackParamList } from '@/navigation'
import { useApp } from '@/state'
import { useColors } from '@/theme'
import { watchStatusOption, watchStatusOptions, type WatchStatus } from '@/watchlist'

type Stack = StackNavigationProp<RootStackParamList>
type WatchlistFilter = 'all' | WatchStatus

const filters: { value: WatchlistFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...watchStatusOptions.map((option) => ({ value: option.value, label: option.label })),
]

export function WatchlistScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { watchlist, progressFor, watchStatusFor, hydrateOnlineTitles } = useApp()
  const [filter, setFilter] = useState<WatchlistFilter>('all')
  const filterKeys = useMemo(() => filters.map((option) => option.value), [])
  const items = useMemo(
    () => watchlist.map(getTitle).filter((title): title is Title => Boolean(title)),
    [watchlist],
  )
  const visible = useMemo(
    () => (filter === 'all' ? items : items.filter((title) => watchStatusFor(title.id) === filter)),
    [filter, items, watchStatusFor],
  )
  const gridItems = useMemo<PosterGridItem[]>(() => visible.map((title) => {
    const status = watchStatusFor(title.id)
    const label = status ? watchStatusOption(status).label : 'Watch Later'
    const entry = progressFor(title.id)
    return {
      title,
      subtitle: title.year ? `${label} · ${title.year}` : label,
      progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
      online: title.source === 'online',
    }
  }), [visible, watchStatusFor, progressFor])

  const handleVisibleItems = useCallback((slice: PosterGridItem[]) => {
    const missingIds = slice
      .filter((entry) => entry.title.source === 'online' && (!entry.title.posterPath || /^(?:Movie|TV show) #\d+$/.test(entry.title.name)))
      .map((entry) => entry.title.id)
    if (missingIds.length) hydrateOnlineTitles(missingIds)
  }, [hydrateOnlineTitles])

  const { gestures: tabSwipeGestures, contentRef: tabContentRef } = useTabSwipe({
    tabs: filterKeys,
    value: filter,
    onChange: (next) => {
      triggerHaptic('selection')
      setFilter(next)
    },
    enabled: items.length > 0,
  })

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Watchlist" onBack={() => navigation.goBack()} />
      {items.length ? (
        <View layout={{ flex: 1 }} gestureRecognizers={tabSwipeGestures}>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 20, paddingBottom: 14 }}>
            {filters.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={filter === option.value}
                onPress={() => setFilter(option.value)}
              />
            ))}
          </View>
          <View ref={tabContentRef} layout={{ flex: 1 }}>
            {gridItems.length ? (
              <PosterGridList
                items={gridItems}
                pageSize={20}
                resetKey={filter}
                onVisibleItemsChange={handleVisibleItems}
                topPadding={4}
                bottomPadding={insets.bottom + 28}
                onPress={(title) => navigation.push('Title', { id: title.id })}
              />
            ) : (
              <EmptyState
                icon={listVideoIcon}
                title="Nothing here yet"
                message={`No ${filters.find((option) => option.value === filter)?.label} titles in your watchlist.`}
              />
            )}
          </View>
        </View>
      ) : (
        <EmptyState
          icon={listVideoIcon}
          title="Your watchlist is empty"
          message="Open any movie or show and tap Add to Watchlist to keep it here."
        />
      )}
    </View>
  )
}
