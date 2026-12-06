import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import listVideoIcon from '@/assets/icons/list-video.svg'
import { Chip } from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { GridCard } from '@/components/MediaCard'
import { PageHeader } from '@/components/Screen'
import { useTabSwipe } from '@/components/SwipeTabs'
import { getTitle, type Title } from '@/data/catalog'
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
  const { watchlist, progressFor, watchStatusFor } = useApp()
  const [filter, setFilter] = useState<WatchlistFilter>('all')
  const filterKeys = useMemo(() => filters.map((option) => option.value), [])
  const items = watchlist.map(getTitle).filter((title): title is Title => Boolean(title))
  const visible = filter === 'all' ? items : items.filter((title) => watchStatusFor(title.id) === filter)
  const { gestures: tabSwipeGestures, contentRef: tabContentRef } = useTabSwipe({
    tabs: filterKeys,
    value: filter,
    onChange: setFilter,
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
          {visible.length ? (
            <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
              <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
                {visible.map((title) => {
                  const status = watchStatusFor(title.id)
                  const label = status ? watchStatusOption(status).label : 'Watch Later'
                  return (
                    <GridCard
                      key={title.id}
                      title={title}
                      subtitle={title.year ? `${label} · ${title.year}` : label}
                      progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                      onPress={() => navigation.push('Title', { id: title.id })}
                    />
                  )
                })}
              </ScrollViewContent>
            </ScrollView>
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
