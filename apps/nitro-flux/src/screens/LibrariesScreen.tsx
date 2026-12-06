import { tmdbCollections } from '@/local-library'
import { ArtworkImage } from '@/components/ArtworkImage'
import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import arrowUpDownIcon from '@/assets/icons/arrow-up-down.svg'
import calendarIcon from '@/assets/icons/calendar.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import collectionsIcon from '@/assets/icons/collections.svg'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import plusIcon from '@/assets/icons/plus.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { Chip, PrimaryButton } from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { Poster } from '@/components/Poster'
import { PosterGridList, type PosterGridItem } from '@/components/PosterGridList'
import { Pressable } from '@/components/Pressable'
import { PageHeader } from '@/components/Screen'
import { useTabSwipe } from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import {
  getTitle,
  titleHasFile,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { useApp } from '@/state'
import { triggerHaptic } from '@/haptics'
import { useTabSwitcher } from '@/tab-context'
import { glass, useColors } from '@/theme'

type LibraryTab = 'all' | 'movies' | 'shows' | 'collections'
type SortMode = 'recent' | 'name' | 'year' | 'rating'

type Stack = StackNavigationProp<RootStackParamList>

const tabOptions: { value: LibraryTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movies', label: 'Movies' },
  { value: 'shows', label: 'TV Shows' },
  { value: 'collections', label: 'Collections' },
]

const sortOptions: { value: SortMode; label: string; short: string }[] = [
  { value: 'recent', label: 'Recently added', short: 'Recent' },
  { value: 'name', label: 'Name', short: 'Name' },
  { value: 'year', label: 'Year', short: 'Year' },
  { value: 'rating', label: 'Rating', short: 'Rating' },
]

export function LibrariesScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { activeTab, showTab } = useTabSwitcher()
  const { preferences, isHidden, isFamilyAllowed, progressFor, customCollections, createCollection, collectionsSynced, libraryCatalog: catalog, serverTmdbCollections, requestServerCollections, hydrateOnlineTitles } = useApp()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const [tab, setTab] = useState<LibraryTab>('all')
  useEffect(() => {
    if (activeTab === 'libraries' && tab === 'collections') requestServerCollections()
  }, [activeTab, requestServerCollections, tab])
  const [sort, setSort] = useState<SortMode>('recent')
  const [unwatchedOnly, setUnwatchedOnly] = useState(false)
  const [genre, setGenre] = useState<string | undefined>()
  const [maxRuntime, setMaxRuntime] = useState<number | undefined>()
  const [offlineFilter, setOfflineFilter] = useState(false)
  const offlineOnly = preferences.mode === 'hybrid' && offlineFilter
  const [sheet, setSheet] = useState<'sort' | 'filter' | 'genre' | 'runtime' | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [collectionName, setCollectionName] = useState('')
  const [collectionLimit, setCollectionLimit] = useState(20)
  const tabKeys = useMemo(() => tabOptions.map((option) => option.value), [])
  const { gestures: tabSwipeGestures, contentRef: tabContentRef } = useTabSwipe({
    tabs: tabKeys,
    value: tab,
    onChange: (nextTab) => {
      triggerHaptic('selection')
      setTab(nextTab)
    },
    enabled: !sheet && !createOpen,
  })

  const genreList = useMemo(
    () => [...new Set(catalog.flatMap((title) => title.genres))].sort(),
    [catalog],
  )

  const visible = useMemo(() => {
    const base = catalog.filter((title) => tab === 'movies' ? title.kind === 'movie' : tab === 'shows' ? title.kind === 'series' : true)
    const filtered = base
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .filter((title) => !genre || title.genres.includes(genre))
      .filter((title) => tab === 'shows' || !maxRuntime || title.runtime <= maxRuntime)
      .filter((title) => !offlineOnly || (title.source === 'local' && titleHasFile(title)))
      .filter((title) => {
        if (!unwatchedOnly) return true
        const entry = progressFor(title.id)
        return !entry || entry.position / entry.duration < 0.95
      })
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'year') return b.year - a.year
      if (sort === 'rating') return b.rating - a.rating
      return b.addedAt - a.addedAt
    })
  }, [tab, sort, unwatchedOnly, genre, maxRuntime, offlineOnly, isHidden, isFamilyAllowed, progressFor, catalog])

  const open = useCallback((title: Title) => navigation.navigate('Title', { id: title.id }), [navigation])
  const sortLabel = sortOptions.find((option) => option.value === sort)?.short ?? 'Recent'
  const filterCount = [genre, maxRuntime, unwatchedOnly, offlineOnly].filter(Boolean).length
  const goHome = () => showTab('home')
  const automatic = useMemo(
    () => (tab === 'collections'
      ? tmdbCollections(catalog.filter((item) => !isHidden(item.id) && isFamilyAllowed(item)))
      : []),
    [tab, catalog, isHidden, isFamilyAllowed],
  )
  const custom = useMemo(() => {
    if (tab !== 'collections') return []
    return [...automatic, ...customCollections].map((entry) => ({
      automatic: entry.id.startsWith('tmdb-'),
      id: entry.id,
      name: entry.name,
      count: entry.titleIds.length,
      cover: entry.titleIds.map(getTitle).find((title): title is Title => Boolean(title)),
      poster: undefined as string | undefined,
    })).concat(serverTmdbCollections.map((entry) => ({
      ...entry, automatic: true, cover: undefined, poster: entry.poster,
    })))
  }, [tab, automatic, customCollections, serverTmdbCollections])

  const gridItems = useMemo<PosterGridItem[]>(() => visible.map((title) => {
    const entry = progressFor(title.id)
    return {
      title,
      progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
      online: title.source === 'online',
    }
  }), [visible, progressFor])

  const handleVisibleItems = useCallback((slice: PosterGridItem[]) => {
    if (activeTab !== 'libraries') return
    const missingIds = slice
      .filter((entry) => entry.title.source === 'online' && (!entry.title.posterPath || /^(?:Movie|TV show) #\d+$/.test(entry.title.name)))
      .map((entry) => entry.title.id)
    if (missingIds.length) hydrateOnlineTitles(missingIds)
  }, [activeTab, hydrateOnlineTitles])

  const gridResetKey = `${tab}:${sort}:${genre ?? ''}:${maxRuntime ?? ''}:${unwatchedOnly ? '1' : '0'}:${offlineOnly ? '1' : '0'}`
  const create = () => {
    const name = collectionName.trim()
    if (!name) return
    const id = createCollection(name)
    setCollectionName('')
    setCreateOpen(false)
    navigation.navigate('CustomCollection', { id })
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title="Libraries"
        onBack={goHome}
        right={(
          <View layout={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onlineEnabled ? (
              <Pressable
                onPress={() => navigation.navigate('Calendar')}
                haptic="light"
                pressScale={0.92}
                layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 0.75 }}
                style={{ background: glass.pill, borderColor: glass.border, cornerRadius: 999 }}
              >
                <Icon source={calendarIcon} size={18} color={colors.ink} />
              </Pressable>
            ) : null}
            {tab !== 'collections' ? (
              <View
                layout={{ height: 44, flexDirection: 'row', alignItems: 'center', borderWidth: 0.75 }}
                style={{ background: glass.pill, borderColor: glass.border, cornerRadius: 999 }}
              >
                <Pressable
                  onPress={() => setSheet('sort')}
                  haptic="light"
                  pressScale={0.96}
                  layout={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 14, paddingRight: 12 }}
                >
                  <Icon source={arrowUpDownIcon} size={14} color={colors.ink} />
                  <Text weight="medium" fontSize={12.5} color={colors.ink}>{sortLabel}</Text>
                </Pressable>
                <View layout={{ width: 1, height: 18 }} style={{ background: glass.borderSoft }} />
                <Pressable
                  onPress={() => setSheet('filter')}
                  haptic="light"
                  pressScale={0.96}
                  layout={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 14 }}
                >
                  <Icon source={slidersIcon} size={15} color={colors.ink} />
                  {filterCount ? (
                    <View
                      layout={{ height: 18, minWidth: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}
                      style={{ background: colors.ink, cornerRadius: 999 }}
                    >
                      <Text weight="bold" fontSize={11} color={colors.canvas}>{String(filterCount)}</Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      />
      <View layout={{ flex: 1 }} gestureRecognizers={tabSwipeGestures}>
        <View layout={{ paddingHorizontal: 20, paddingBottom: 12 }}>
          <View
            layout={{ height: 46, flexDirection: 'row', padding: 3, gap: 2, borderWidth: 0.75 }}
            style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 999 }}
          >
            {tabOptions.map((option) => {
              const active = tab === option.value
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setTab(option.value)}
                  haptic={active ? undefined : 'selection'}
                  layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, borderWidth: active ? 0.75 : 0 }}
                  style={{ background: active ? glass.lens : undefined, borderColor: active ? glass.borderStrong : undefined, cornerRadius: 999 }}
                >
                  <Text
                    weight={active ? 'bold' : 'medium'}
                    fontSize={13}
                    color={active ? colors.ink : colors.muted}
                    numberOfLines={1}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>

        <View ref={tabContentRef} layout={{ flex: 1 }}>
          {tab === 'collections' ? (
            <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
              <ScrollViewContent layout={{ paddingBottom: insets.bottom + 94 }}>
                {custom.length ? (
                  <View layout={{ paddingHorizontal: 20, gap: 10 }}>
                    {custom.slice(0, collectionLimit).map((entry) => (
                      <Pressable
                        key={entry.id}
                        onPress={() => entry.automatic ? navigation.navigate('Collection', { id: entry.id }) : navigation.navigate('CustomCollection', { id: entry.id })}
                        layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderWidth: 0.75 }}
                        style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 18 }}
                      >
                        {entry.cover ? (
                          <Poster title={entry.cover} width={44} height={64} radius={8} />
                        ) : entry.poster ? (
                          <View layout={{ width: 44, height: 64, overflow: 'hidden' }} style={{ cornerRadius: 8 }}>
                            <ArtworkImage url={entry.poster} />
                          </View>
                        ) : (
                          <View layout={{ width: 44, height: 64, alignItems: 'center', justifyContent: 'center', borderWidth: 0.75 }} style={{ background: glass.pill, borderColor: glass.borderSoft, cornerRadius: 8 }}>
                            <Icon source={folderIcon} size={20} color={colors.muted} />
                          </View>
                        )}
                        <View layout={{ flex: 1, gap: 2 }}>
                          <Text weight="bold" fontSize={15} color={colors.ink} numberOfLines={1}>{entry.name}</Text>
                          <Text weight="regular" fontSize={12} color={colors.muted}>
                            {`${entry.count} ${entry.count === 1 ? 'title' : 'titles'} · ${entry.automatic ? 'TMDB' : 'Custom'}`}
                          </Text>
                        </View>
                        <Icon source={chevronRight} size={18} color={colors.muted} />
                      </Pressable>
                    ))}
                    {collectionLimit < custom.length ? (
                      <Pressable
                        onPress={() => setCollectionLimit((count) => count + 20)}
                        haptic="selection"
                        layout={{ marginTop: 4, alignItems: 'center', justifyContent: 'center', padding: 12, borderWidth: 0.75 }}
                        style={{ background: glass.pill, borderColor: glass.borderSoft, cornerRadius: 18 }}
                      >
                        <Text weight="medium" fontSize={13} color={colors.ink}>
                          {`Show more collections (${custom.length - collectionLimit} remaining)`}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => setCreateOpen(true)}
                      layout={{ marginTop: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, borderWidth: 1 }}
                      style={{ borderColor: colors.line, cornerRadius: 18 }}
                    >
                      <Icon source={plusIcon} size={16} color={colors.ink} />
                      <Text weight="medium" fontSize={14} color={colors.ink}>New collection</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View layout={{ paddingHorizontal: 20, paddingTop: 8, minHeight: 390 }}>
                    <EmptyState
                      icon={collectionsIcon}
                      title="No collections yet"
                      message="Franchise collections appear here automatically from TMDB. Create your own to group titles for a mood or a movie night."
                      action={{ label: 'Create collection', onPress: () => setCreateOpen(true) }}
                    />
                  </View>
                )}
              </ScrollViewContent>
            </ScrollView>
          ) : gridItems.length ? (
            <PosterGridList
              items={gridItems}
              pageSize={20}
              resetKey={gridResetKey}
              onVisibleItemsChange={handleVisibleItems}
              topPadding={4}
              bottomPadding={insets.bottom + 94}
              onPress={open}
            />
          ) : (
            <View layout={{ flex: 1, paddingHorizontal: 20, paddingBottom: insets.bottom + 94 }}>
              <EmptyState
                icon={filmIcon}
                title={filterCount ? 'No titles match this filter' : preferences.mode === 'online' ? 'No saved titles yet' : 'Your library is empty'}
                message={filterCount
                  ? 'Clear the filters to see every title again.'
                  : preferences.mode === 'online'
                    ? 'Save a movie or show from Search and it will appear here.'
                    : 'Add a media folder and Flux will bring your movies and shows together here.'}
                action={filterCount || preferences.mode !== 'online' ? { label: filterCount ? 'Clear filters' : 'Add media folder', onPress: () => {
                  if (filterCount) {
                    setGenre(undefined)
                    setMaxRuntime(undefined)
                    setUnwatchedOnly(false)
                    setOfflineFilter(false)
                  } else {
                    navigation.navigate('SettingsPage', { page: 'folders' })
                  }
                } } : undefined}
              />
            </View>
          )}
        </View>
      </View>

      <BottomSheet open={sheet === 'sort'} title="Sort by" onClose={() => setSheet(null)}>
        {sortOptions.map((option) => (
          <SheetRow
            key={option.value}
            label={option.label}
            role="radio"
            active={sort === option.value}
            onPress={() => {
              setSort(option.value)
              setSheet(null)
            }}
          />
        ))}
      </BottomSheet>

      <BottomSheet open={sheet === 'filter'} title="Filter" onClose={() => setSheet(null)}>
        <SheetRow label="Genre" value={genre ?? 'Any'} onPress={() => setSheet('genre')} />
        {tab !== 'shows' ? (
          <SheetRow
            label="Movie runtime"
            value={maxRuntime ? `Up to ${maxRuntime} min` : 'Any'}
            onPress={() => setSheet('runtime')}
          />
        ) : null}
        <SheetRow label="Unwatched only" role="switch" active={unwatchedOnly} onPress={() => setUnwatchedOnly((value) => !value)} />
        {preferences.mode === 'hybrid' ? (
          <SheetRow label="Offline only" role="switch" active={offlineOnly} onPress={() => setOfflineFilter((value) => !value)} />
        ) : null}
        {filterCount ? (
          <View layout={{ paddingTop: 8 }}>
            <PrimaryButton
              label="Clear filters"
              onPress={() => {
                setGenre(undefined)
                setMaxRuntime(undefined)
                setUnwatchedOnly(false)
                setOfflineFilter(false)
                setSheet(null)
              }}
            />
          </View>
        ) : (
          <View layout={{ paddingHorizontal: 14, paddingVertical: 12 }}>
            <Text weight="regular" fontSize={12} color={colors.muted}>
              Genres: {genreList.slice(0, 8).join(', ')}
            </Text>
          </View>
        )}
      </BottomSheet>

      <BottomSheet open={sheet === 'genre'} title="Genre" onClose={() => setSheet('filter')}>
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8, paddingBottom: 12 }}>
          <Chip label="Any genre" selected={!genre} onPress={() => { setGenre(undefined); setSheet('filter') }} />
          {genreList.map((value) => (
            <Chip
              key={value}
              label={value}
              selected={genre === value}
              onPress={() => {
                setGenre(value)
                setSheet('filter')
              }}
            />
          ))}
        </View>
      </BottomSheet>

      <BottomSheet open={sheet === 'runtime'} title="Movie runtime" onClose={() => setSheet('filter')}>
        <View layout={{ paddingBottom: 8 }}>
          <SheetRow label="Any runtime" role="radio" active={!maxRuntime} onPress={() => { setMaxRuntime(undefined); setSheet('filter') }} />
          {[60, 90, 120, 150].map((value) => (
            <SheetRow
              key={value}
              label={`Up to ${value} minutes`}
              role="radio"
              active={maxRuntime === value}
              onPress={() => {
                setMaxRuntime(value)
                setSheet('filter')
              }}
            />
          ))}
        </View>
      </BottomSheet>

      <BottomSheet open={createOpen} title="New collection" onClose={() => setCreateOpen(false)}>
        <View layout={{ paddingHorizontal: 14, paddingBottom: 10 }}>
          <View layout={{ minHeight: 52, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 0.75 }} style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 14 }}>
            <TextInput
              placeholder="Collection name"
              defaultValue={collectionName}
                  onBeforeTextChange={collectionsSynced ? ({ proposedText }) => proposedText.slice(0, 50) : undefined}
              onTextChanged={(change) => setCollectionName(change.text)}
              layout={{ minHeight: 52 }}
            />
          </View>
        </View>
        <View layout={{ paddingHorizontal: 14, paddingBottom: 8 }}>
          <PrimaryButton label="Create" onPress={create} disabled={!collectionName.trim()} />
        </View>
      </BottomSheet>
    </View>
  )
}
