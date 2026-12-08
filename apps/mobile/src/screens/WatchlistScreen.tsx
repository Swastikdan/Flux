import {
  Keyboard,
  TextInput,
  View,
  useKeyboardInset,
  useSafeAreaInsets,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import chevronDownIcon from '@/assets/icons/chevron-down.svg'
import closeIcon from '@/assets/icons/close.svg'
import filmIcon from '@/assets/icons/film.svg'
import listVideoIcon from '@/assets/icons/list-video.svg'
import searchIcon from '@/assets/icons/search.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import tvIcon from '@/assets/icons/tv.svg'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { PosterGridList, type PosterGridItem } from '@/components/PosterGridList'
import { Pressable } from '@/components/Pressable'
import { PullToRefresh } from '@/components/PullToRefresh'
import { PageHeader } from '@/components/Screen'
import { useTabSwipe } from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import { getTitle, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import type { RootStackParamList } from '@/navigation'
import { useApp, usePlaybackProgress } from '@/state'
import { useColors } from '@/theme'
import {
  noMoodIcon,
  watchMoodOption,
  watchMoodOptions,
  watchStatusOption,
  watchStatusOptions,
  type WatchMood,
  type WatchStatus,
} from '@/watchlist'

type Stack = StackNavigationProp<RootStackParamList>
type WatchlistFilter = 'all' | WatchStatus
type MoodFilter = 'all' | WatchMood | 'none'
type TypeFilter = 'all' | 'movie' | 'series'
type Sheet = 'mood' | 'type' | null

const statusFilters: { value: WatchlistFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...watchStatusOptions.map((option) => ({ value: option.value, label: option.label })),
]

const typeFilters: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'movie', label: 'Movies' },
  { value: 'series', label: 'TV Shows' },
]

function StatusChip({
  label,
  active,
  onPress,
}: {
  label: string
  active: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={active ? undefined : 'selection'}
      pressScale={0.95}
      layout={{ minHeight: 38, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 0.75 }}
      style={{ background: active ? colors.brand : colors.surface, borderColor: active ? colors.brand : colors.line, cornerRadius: 999 }}
    >
      <Text weight={active ? 'bold' : 'medium'} fontSize={12.5} color={active ? colors.onBrand : colors.ink}>
        {label}
      </Text>
    </Pressable>
  )
}

function FilterButton({
  icon,
  label,
  active,
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['source']
  label: string
  active: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      pressScale={0.96}
      layout={{
        minHeight: 40,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 12,
        borderWidth: 0.75,
      }}
      style={{
        background: colors.surface,
        borderColor: active ? colors.brand : colors.line,
        cornerRadius: 999,
      }}
    >
      <Icon source={icon} size={16} color={colors.ink} />
      <Text weight="medium" fontSize={12.5} color={colors.ink}>{label}</Text>
      <Icon source={chevronDownIcon} size={14} color={colors.muted} />
    </Pressable>
  )
}

export function WatchlistScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const inputRef = useRef<TextInputRef>(null)
  const { watchlist, watchStatusFor, moodFor, hydrateOnlineTitles, refreshLibrary, refreshServer, preferences } = useApp()
  const { progressFor } = usePlaybackProgress()
  const [filter, setFilter] = useState<WatchlistFilter>('all')
  const [moodFilter, setMoodFilter] = useState<MoodFilter>('all')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [query, setQuery] = useState('')
  const [sheet, setSheet] = useState<Sheet>(null)

  const filterKeys = useMemo(() => statusFilters.map((option) => option.value), [])
  const items = useMemo(
    () => watchlist.map(getTitle).filter((title): title is Title => Boolean(title)),
    [watchlist],
  )
  const searching = Boolean(query.trim())

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return items.filter((title) => {
      if (filter !== 'all' && watchStatusFor(title.id) !== filter) return false
      if (typeFilter !== 'all' && title.kind !== typeFilter) return false
      const mood = moodFor(title.id)
      if (moodFilter === 'none' && mood) return false
      if (moodFilter !== 'all' && moodFilter !== 'none' && mood !== moodFilter) return false
      if (!needle) return true
      return [title.name, title.overview, title.director, ...title.genres, ...title.cast]
        .some((value) => value.toLowerCase().includes(needle))
    })
  }, [filter, items, moodFilter, moodFor, query, typeFilter, watchStatusFor])

  const gridItems = useMemo<PosterGridItem[]>(() => visible.map((title) => {
    const status = watchStatusFor(title.id)
    const mood = moodFor(title.id)
    const label = mood ? watchMoodOption(mood).label : status ? watchStatusOption(status).label : 'Watch Later'
    const entry = progressFor(title.id)
    return {
      title,
      subtitle: title.year ? `${label} · ${title.year}` : label,
      progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
      online: title.source === 'online',
    }
  }), [moodFor, progressFor, visible, watchStatusFor])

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
    enabled: items.length > 0 && !searching,
  })

  const moodOption = moodFilter !== 'all' && moodFilter !== 'none' ? watchMoodOption(moodFilter) : null
  const moodLabel = moodFilter === 'all' ? 'All moods' : moodFilter === 'none' ? 'No mood' : moodOption!.label
  const typeLabel = typeFilters.find((option) => option.value === typeFilter)?.label ?? 'All types'
  const typeIcon = typeFilter === 'series' ? tvIcon : filmIcon
  const filtered = filter !== 'all' || moodFilter !== 'all' || typeFilter !== 'all' || searching

  const clearFilters = () => {
    setFilter('all')
    setMoodFilter('all')
    setTypeFilter('all')
    setQuery('')
    inputRef.current?.setText('')
    void Keyboard.dismiss().catch(() => {})
  }

  const closeSheet = () => setSheet(null)
  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (preferences.mode !== 'online' && preferences.source !== 'server' && preferences.source !== 'online') {
      tasks.push(refreshLibrary())
    }
    if (preferences.mode !== 'online' && ['all', 'server'].includes(preferences.source)) {
      tasks.push(refreshServer())
    }
    const onlineIds = items.filter((item) => item.source === 'online').map((item) => item.id)
    if (onlineIds.length) hydrateOnlineTitles(onlineIds)
    await Promise.allSettled(tasks)
  }, [hydrateOnlineTitles, items, preferences.mode, preferences.source, refreshLibrary, refreshServer])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Watchlist" onBack={() => navigation.goBack()} />

      <View layout={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        <View
          layout={{
            minHeight: 46,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingLeft: 14,
            paddingRight: 10,
            borderWidth: 0.75,
          }}
          style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
        >
          <Icon source={searchIcon} size={17} color={colors.muted} />
          <TextInput
            ref={inputRef}
            placeholder="Search your watchlist"
            onTextChanged={(change) => setQuery(change.text)}
            layout={{ minHeight: 46, flex: 1 }}
          />
          {searching ? (
            <Pressable
              onPress={() => {
                inputRef.current?.setText('')
                setQuery('')
              }}
              haptic="light"
              layout={{ width: 26, height: 26, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.hover, cornerRadius: 999 }}
            >
              <Icon source={closeIcon} size={15} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View ref={tabContentRef} layout={{ flex: 1 }} gestureRecognizers={tabSwipeGestures}>
        <View layout={{ paddingHorizontal: 20, paddingBottom: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {statusFilters.map((option) => (
            <StatusChip
              key={option.value}
              label={option.label}
              active={filter === option.value}
              onPress={() => {
                if (filter === option.value) return
                triggerHaptic('selection')
                setFilter(option.value)
              }}
            />
          ))}
        </View>

        <View layout={{ paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', gap: 8 }}>
          <FilterButton
            icon={typeIcon}
            label={typeLabel}
            active={typeFilter !== 'all'}
            onPress={() => setSheet('type')}
          />
          <FilterButton
            icon={moodFilter === 'none' ? noMoodIcon : moodOption?.icon ?? slidersIcon}
            label={moodLabel}
            active={moodFilter !== 'all'}
            onPress={() => setSheet('mood')}
          />
        </View>

        {items.length === 0 ? (
          <PullToRefresh onRefresh={handleRefresh} enabled={!sheet} indicatorTop={8}>
            <EmptyState
              icon={listVideoIcon}
              title="Your watchlist is empty"
              message="Open any movie or show and tap Add to Watchlist to keep it here."
            />
          </PullToRefresh>
        ) : gridItems.length ? (
          <PosterGridList
            items={gridItems}
            pageSize={21}
            resetKey={`${filter}:${moodFilter}:${typeFilter}:${query.trim()}`}
            onVisibleItemsChange={handleVisibleItems}
            topPadding={4}
            bottomPadding={insets.bottom + keyboardInset + 28}
            onRefresh={handleRefresh}
            refreshIndicatorTop={8}
            onPress={(title) => navigation.push('Title', { id: title.id })}
          />
        ) : (
          <PullToRefresh onRefresh={handleRefresh} enabled={!sheet} indicatorTop={8}>
            <EmptyState
              icon={listVideoIcon}
              title="No titles match"
              message={searching ? `Nothing matched “${query.trim()}”.` : 'Try another status, type, or mood.'}
              action={filtered ? { label: 'Clear filters', onPress: clearFilters, primary: false } : undefined}
            />
          </PullToRefresh>
        )}
      </View>

      <BottomSheet open={sheet === 'mood'} title="Mood" onClose={closeSheet}>
        <SheetRow
          label="All moods"
          icon={slidersIcon}
          role="radio"
          active={moodFilter === 'all'}
          onPress={() => {
            setMoodFilter('all')
            closeSheet()
          }}
        />
        {watchMoodOptions.map((option) => (
          <SheetRow
            key={option.value}
            label={option.label}
            icon={option.icon}
            role="radio"
            active={moodFilter === option.value}
            onPress={() => {
              setMoodFilter(option.value)
              closeSheet()
            }}
          />
        ))}
        <SheetRow
          label="No mood"
          icon={noMoodIcon}
          role="radio"
          active={moodFilter === 'none'}
          onPress={() => {
            setMoodFilter('none')
            closeSheet()
          }}
        />
      </BottomSheet>

      <BottomSheet open={sheet === 'type'} title="Type" onClose={closeSheet}>
        {typeFilters.map((option) => (
          <SheetRow
            key={option.value}
            label={option.label}
            icon={option.value === 'series' ? tvIcon : filmIcon}
            role="radio"
            active={typeFilter === option.value}
            onPress={() => {
              setTypeFilter(option.value)
              closeSheet()
            }}
          />
        ))}
      </BottomSheet>
    </View>
  )
}
