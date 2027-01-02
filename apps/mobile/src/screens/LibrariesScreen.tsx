import { desktop, fieldHeight, pageGutter } from '@/desktop'
import { desktopGutter, metrics } from '@/layout-metrics'
import { type StackNavigationProp, useNavigation } from 'nitro-ui-navigation'
import {
  ScrollView,
  ScrollViewContent,
  TextInput,
  useSafeAreaInsets,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import calendarIcon from '@/assets/icons/calendar.svg'
import chevronDownIcon from '@/assets/icons/chevron-down.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import collectionsIcon from '@/assets/icons/collections.svg'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import plusIcon from '@/assets/icons/plus.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import arrowUpDownIcon from '@/assets/icons/arrow-up-down.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { EmptyState } from '@/components/EmptyState'
import { anchorOf, FloatingMenu, FloatingMenuItem, type MenuAnchor } from '@/components/FloatingMenu'
import { Icon } from '@/components/Icon'
import { warmTitleArt } from '@/components/MediaCard'
import { Poster } from '@/components/Poster'
import { type PosterGridItem, PosterGridList } from '@/components/PosterGridList'
import { Pressable } from '@/components/Pressable'
import { PullToRefresh } from '@/components/PullToRefresh'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup } from '@/components/Settings'
import { SwipeTabBar, type SwipeTabOption, tabStripHeight, useTabSwipe } from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { getTitle, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import { tmdbCollections } from '@/local-library'
import type { RootStackParamList } from '@/navigation'
import { useOpenSettings } from '@/settings-nav'
import { useLabs } from '@/labs'
import { usePlayTitle } from '@/play-title'
import { resumeItem } from '@/resume-item'
import { useApp, usePlaybackProgress } from '@/state'
import { tabBarHeight, useDockScroll, useTabSwitcher } from '@/tab-context'
import { ActionBar, PrimaryButton } from '@/components/Buttons'
import { alphaColor, useColors } from '@/theme'

type LibraryTab = 'watchlist' | 'history' | 'all' | 'movies' | 'shows' | 'local' | 'collections'
type SortMode = 'recent' | 'name' | 'year' | 'rating'

type Stack = StackNavigationProp<RootStackParamList>

const tabOptions: SwipeTabOption<LibraryTab>[] = [
  { value: 'all', label: 'All' },
  { value: 'movies', label: 'Movies' },
  { value: 'shows', label: 'Shows' },
  { value: 'local', label: 'Local' },
  { value: 'collections', label: 'Collections' },
]

const desktopTabOptions: SwipeTabOption<LibraryTab>[] = [
  { value: 'all', label: 'All' },
  { value: 'movies', label: 'Movies' },
  { value: 'shows', label: 'TV Shows' },
  { value: 'watchlist', label: 'Watchlist' },
  { value: 'local', label: 'Local' },
]

const sortOptions: { value: SortMode; label: string; short: string }[] = [
  { value: 'recent', label: 'Recently added', short: 'Recent' },
  { value: 'name', label: 'Name', short: 'Name' },
  { value: 'year', label: 'Year', short: 'Year' },
  { value: 'rating', label: 'Rating', short: 'Rating' },
]

function GridIcon({ color }: { color: string }) {
  return (
    <View layout={{ width: 13, height: 13, gap: 2 }}>
      <View layout={{ flexDirection: 'row', gap: 2 }}>
        <View layout={{ width: 5.5, height: 5.5, borderWidth: 1.3 }} style={{ borderColor: color, cornerRadius: 1.5 }} />
        <View layout={{ width: 5.5, height: 5.5, borderWidth: 1.3 }} style={{ borderColor: color, cornerRadius: 1.5 }} />
      </View>
      <View layout={{ flexDirection: 'row', gap: 2 }}>
        <View layout={{ width: 5.5, height: 5.5, borderWidth: 1.3 }} style={{ borderColor: color, cornerRadius: 1.5 }} />
        <View layout={{ width: 5.5, height: 5.5, borderWidth: 1.3 }} style={{ borderColor: color, cornerRadius: 1.5 }} />
      </View>
    </View>
  )
}

function ListIcon({ color }: { color: string }) {
  return (
    <View layout={{ width: 13, height: 11, justifyContent: 'space-between' }}>
      {[0, 1, 2].map((row) => (
        <View key={row} layout={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <View layout={{ width: 2, height: 2 }} style={{ background: color, cornerRadius: 999 }} />
          <View layout={{ flex: 1, height: 1.5 }} style={{ background: color, cornerRadius: 1 }} />
        </View>
      ))}
    </View>
  )
}

function DesktopToolbarButton({
  label,
  icon,
  trailingIcon,
  badge,
  active = false,
  onPress,
}: {
  label?: string
  icon?: typeof slidersIcon
  trailingIcon?: typeof chevronDownIcon
  badge?: number
  active?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
      <Pressable
        onPress={onPress}
        enforceMinSize={false}
        pressScale={0.97}
        layout={{
          height: tabStripHeight,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingHorizontal: label ? 12 : 0,
          width: label ? undefined : tabStripHeight,
          borderWidth: metrics.hairline,
        }}
        style={{
          cornerRadius: 999,
          background: active ? colors.hover : colors.surface,
          borderColor: active ? alphaColor(colors.ink, 0.22) : alphaColor(colors.ink, 0.1),
        }}
      >
        {icon ? <Icon source={icon} size={14} color={colors.ink} /> : null}
        {label ? (
          <Text weight="medium" fontSize={12.5} color={colors.ink} numberOfLines={1}>
            {label}
          </Text>
        ) : null}
        {badge ? (
          <View
            layout={{
              height: 16,
              minWidth: 16,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 4,
            }}
            style={{ background: colors.brand, cornerRadius: 999 }}
          >
            <Text weight="bold" fontSize={10} color={colors.onBrand}>
              {String(badge)}
            </Text>
          </View>
        ) : null}
        {trailingIcon ? <Icon source={trailingIcon} size={13} color={colors.muted} /> : null}
      </Pressable>
  )
}

export function LibrariesScreen({
  initialTab = 'all',
  mode = 'library',
}: {
  initialTab?: LibraryTab
  mode?: 'library' | 'collections' | 'history'
} = {}) {
  const navigation = useNavigation<Stack>()
  const openSettings = useOpenSettings()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const contentBottomPadding = desktop ? 36 : insets.bottom + tabBarHeight + 38
  const { activeTab, showTab } = useTabSwitcher()
  const {
    preferences,
    isHidden,
    isFamilyAllowed,
    familyRatingsLoading,
    syncPebbly,
    customCollections,
    createCollection,
    collectionsSynced,
    libraryCatalog: catalog,
    watchlist,
    serverTmdbCollections,
    requestServerCollections,
    hydrateOnlineTitles,
    refreshLibrary,
    refreshServer,
  } = useApp()
  const { progressFor, progress, isEpisodeWatched } = usePlaybackProgress()
  const play = usePlayTitle()
  const [tab, setTab] = useState<LibraryTab>(initialTab)
  useEffect(() => {
    if (activeTab === 'libraries' && tab === 'collections') requestServerCollections()
  }, [activeTab, requestServerCollections, tab])
  const [listMode,setListMode]=useState(false)
  const [sort, setSort] = useState<SortMode>('recent')
  const [unwatchedOnly, setUnwatchedOnly] = useState(false)
  const [genre, setGenre] = useState<string | undefined>()
  const [maxRuntime, setMaxRuntime] = useState<number | undefined>()
  const [sheet, setSheet] = useState<'sort' | 'filter' | 'genre' | 'runtime' | null>(null)
  const [desktopMenu, setDesktopMenu] = useState<{
    kind: 'sort' | 'genre' | 'filter'
    anchor: MenuAnchor
  } | null>(null)
  const sortTriggerRef = useRef<ViewRef>(null)
  const genreTriggerRef = useRef<ViewRef>(null)
  const filterTriggerRef = useRef<ViewRef>(null)
  const openDesktopMenu = (kind: 'sort' | 'genre' | 'filter', node: ViewRef | null) => {
    const anchor = anchorOf(node)
    if (anchor) setDesktopMenu({ kind, anchor })
  }
  const [createOpen, setCreateOpen] = useState(false)
  const [collectionName, setCollectionName] = useState('')
  const [collectionLimit, setCollectionLimit] = useState(20)
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)
  const tabKeys = useMemo(() => tabOptions.map((option) => option.value), [])
  const { gestures: tabSwipeGestures, contentRef: tabContentRef } = useTabSwipe({
    tabs: tabKeys,
    value: tab,
    onChange: (nextTab) => {
      triggerHaptic('selection')
      setTab(nextTab)
    },
    enabled: !desktop && !sheet && !createOpen,
  })

  const genreList = useMemo(
    () => [...new Set(catalog.flatMap((title) => title.genres))].sort(),
    [catalog],
  )

  const visible = useMemo(() => {
    const ids = tab === 'watchlist' ? watchlist : tab === 'history' ? Object.keys(progress).reverse() : null
    const source = ids ? ids.map(getTitle).filter((item): item is Title => Boolean(item)) : catalog
    const base = source.filter((title) =>
      tab === 'movies'
        ? title.kind === 'movie'
        : tab === 'shows'
          ? title.kind === 'series'
          : tab === 'local'
            ? title.source === 'local'
            : true,
    )
    const filtered = base
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .filter((title) => !genre || title.genres.includes(genre))
      .filter((title) => tab === 'shows' || !maxRuntime || title.runtime <= maxRuntime)
      .filter((title) => {
        if (!unwatchedOnly) return true
        const entry = progressFor(title.id)
        return !entry || entry.position / entry.duration < 0.95
      })
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'year') return b.year - a.year
      if (sort === 'rating') return b.rating - a.rating
      return ids ? 0 : b.addedAt - a.addedAt
    })
  }, [tab, sort, unwatchedOnly, genre, maxRuntime, isHidden, isFamilyAllowed, progressFor, catalog, watchlist, progress, getTitle])

  const open = useCallback(
    (title: Title) => {
      warmTitleArt(title)
      navigation.navigate('Title', { id: title.id })
    },
    [navigation],
  )
  const filterCount = [genre, maxRuntime, unwatchedOnly].filter(Boolean).length
  const goHome = () => showTab('home')
  const automatic = useMemo(
    () =>
      tab === 'collections'
        ? tmdbCollections(catalog.filter((item) => !isHidden(item.id) && isFamilyAllowed(item)))
        : [],
    [tab, catalog, isHidden, isFamilyAllowed],
  )
  const custom = useMemo(() => {
    if (tab !== 'collections') return []
    return [...automatic, ...customCollections]
      .map((entry) => ({
        automatic: entry.id.startsWith('tmdb-'),
        id: entry.id,
        name: entry.name,
        count: entry.titleIds.length,
        cover: entry.titleIds.map(getTitle).find((title): title is Title => Boolean(title)),
        poster: undefined as string | undefined,
      }))
      .concat(
        serverTmdbCollections.map((entry) => ({
          ...entry,
          automatic: true,
          cover: undefined,
          poster: entry.poster,
        })),
      )
  }, [tab, automatic, customCollections, serverTmdbCollections])

  const { artwork, enabled: labFlags } = useLabs()
  const history = desktop && tab === 'history'
  const collectionItems = useMemo<PosterGridItem[]>(
    () =>
      custom.map(({ id, name, count, cover, poster }) => ({
        title: {
          id,
          name,
          posterPath: poster ?? ((cover && artwork?.[cover.id]?.posterPath) || cover?.posterPath) ?? '',
          backdropPath: cover?.backdropPath,
          kind: 'movie',
          tmdbId: 0,
          year: 0,
          rating: 0,
          certification: '',
          runtime: 0,
          genres: [],
          overview: '',
          director: '',
          cast: [],
          country: '',
          addedAt: 0,
          collectionIds: [],
        },
        subtitle: `${count} ${count === 1 ? 'title' : 'titles'}`,
      })),
    [custom, artwork],
  )

  const gridItems = useMemo<PosterGridItem[]>(
    () =>
      visible.map((title) => {
        const entry = progressFor(title.id)
        return {
          title,
          progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
          online: title.source === 'online',
          resume:
            history && entry
              ? resumeItem(
                  title,
                  entry,
                  labFlags.spoilers === true &&
                    !isEpisodeWatched(title.id, entry.season ?? 0, entry.episode ?? 0),
                )
              : undefined,
        }
      }),
    [visible, progressFor, history, labFlags.spoilers, isEpisodeWatched],
  )

  const handleVisibleItems = useCallback(
    (slice: PosterGridItem[]) => {
      if (activeTab !== 'libraries') return
      const missingIds = slice
        .filter(
          (entry) =>
            entry.title.source === 'online' &&
            (!entry.title.posterPath || /^(?:Movie|TV show) #\d+$/.test(entry.title.name)),
        )
        .map((entry) => entry.title.id)
      if (missingIds.length) hydrateOnlineTitles(missingIds)
    },
    [activeTab, hydrateOnlineTitles],
  )

  const gridResetKey = `${tab}:${sort}:${genre ?? ''}:${maxRuntime ?? ''}:${unwatchedOnly ? '1' : '0'}`
  const onDockScroll = useDockScroll('libraries', gridItems.length ? gridResetKey : tab + ':empty')
  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = [syncPebbly()]
    if (preferences.source !== 'server') {
      tasks.push(refreshLibrary())
    }
    if (['all', 'server'].includes(preferences.source)) {
      tasks.push(refreshServer())
    }
    if (tab === 'collections') {
      requestServerCollections()
    }
    await Promise.allSettled(tasks)
  }, [preferences.source, refreshLibrary, refreshServer, requestServerCollections, syncPebbly, tab])
  const create = () => {
    const name = collectionName.trim()
    if (!name) return
    const id = createCollection(name)
    setCollectionName('')
    setCreateOpen(false)
    navigation.navigate('CustomCollection', { id })
  }

  const sortFullLabel = sortOptions.find((option) => option.value === sort)?.label ?? 'Recently added'
  const desktopPageTitle =
    mode === 'collections' ? 'Collections' : mode === 'history' ? 'History' : 'Library'
  const desktopCount = tab === 'collections' ? custom.length : visible.length
  const openCollection = (id: string) =>
    navigation.navigate(
      custom.find((entry) => entry.id === id)?.automatic ? 'Collection' : 'CustomCollection',
      { id },
    )
  const calendarButton = (
    <DesktopToolbarButton icon={calendarIcon} onPress={() => navigation.navigate('Calendar')} />
  )

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {desktop ? (
        <View layout={{ paddingHorizontal: desktopGutter, paddingTop: 20, paddingBottom: 17, gap: 20 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View layout={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
              <Text weight="bold" fontSize={28} lineHeight={34} color={colors.ink}>
                {desktopPageTitle}
              </Text>
              <Text weight="regular" fontSize={13.5} color={colors.muted}>
                {`${desktopCount} ${tab === 'collections' ? 'collection' : 'title'}${desktopCount === 1 ? '' : 's'}`}
              </Text>
            </View>
            {tab === 'collections' ? (
              <>
                <DesktopToolbarButton
                  label="New collection"
                  icon={plusIcon}
                  onPress={() => setCreateOpen(true)}
                />
                {calendarButton}
              </>
            ) : null}
          </View>
          {tab !== 'collections' ? (
            <View
              layout={{
                flexDirection: 'row',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              {mode === 'library' ? (
                <View layout={{ marginRight: 8 }}>
                  <SwipeTabBar options={desktopTabOptions} value={tab} onChange={setTab} />
                </View>
              ) : null}

              {genreList.length > 0 ? (
                <View ref={genreTriggerRef}>
                  <DesktopToolbarButton
                    label={genre ?? 'All genres'}
                    trailingIcon={chevronDownIcon}
                    active={Boolean(genre) || desktopMenu?.kind === 'genre'}
                    onPress={() => openDesktopMenu('genre', genreTriggerRef.current)}
                  />
                </View>
              ) : null}

              <View layout={{ flex: 1, minWidth: 12 }} />

              <View ref={sortTriggerRef}>
                <DesktopToolbarButton
                  label={sortFullLabel}
                  icon={arrowUpDownIcon}
                  trailingIcon={chevronDownIcon}
                  active={desktopMenu?.kind === 'sort'}
                  onPress={() => openDesktopMenu('sort', sortTriggerRef.current)}
                />
              </View>
              <View ref={filterTriggerRef}>
                <DesktopToolbarButton
                  label="Filter"
                  icon={slidersIcon}
                  badge={filterCount || undefined}
                  active={filterCount > 0 || desktopMenu?.kind === 'filter'}
                  onPress={() => openDesktopMenu('filter', filterTriggerRef.current)}
                />
              </View>
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  height: tabStripHeight,
                  padding: 3,
                  gap: 2,
                }}
                style={{ background: alphaColor(colors.ink, 0.06), cornerRadius: 999 }}
              >
                {[
                  { key: 'grid', render: (color: string) => <GridIcon color={color} />, active: !listMode, onPress: () => setListMode(false) },
                  { key: 'list', render: (color: string) => <ListIcon color={color} />, active: listMode, onPress: () => setListMode(true) },
                ].map((entry) => (
                  <Pressable
                    key={entry.key}
                    onPress={entry.onPress}
                    enforceMinSize={false}
                    pressScale={0.95}
                    layout={{
                      width: 32,
                      height: '100%',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{
                      cornerRadius: 999,
                      background: entry.active ? colors.hover : 'transparent',
                    }}
                  >
                    {entry.render(entry.active ? colors.ink : colors.muted)}
                  </Pressable>
                ))}
              </View>
              {calendarButton}
            </View>
          ) : null}
        </View>
      ) : (
        <PageHeader
          title="Libraries"
          onBack={goHome}
          right={
            <View layout={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Pressable
                onPress={() => navigation.navigate('Calendar')}
                haptic="light"
                pressScale={0.92}
                layout={{
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                style={{ background: colors.surface, cornerRadius: 999 }}
              >
                <Icon source={calendarIcon} size={18} color={colors.ink} />
              </Pressable>
              {tab !== 'collections' ? (
                <View
                  layout={{ height: 44, flexDirection: 'row', alignItems: 'center' }}
                  style={{ background: colors.surface, cornerRadius: 999 }}
                >
                  <Pressable
                    onPress={() => setSheet('sort')}
                    haptic="light"
                    pressScale={0.96}
                    layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Icon source={arrowUpDownIcon} size={17} color={colors.ink} />
                  </Pressable>
                  <Pressable
                    onPress={() => setSheet('filter')}
                    haptic="light"
                    pressScale={0.96}
                    layout={{
                      height: 44,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      minWidth: 44,
                      justifyContent: 'center',
                      paddingHorizontal: 8,
                    }}
                  >
                    <Icon source={slidersIcon} size={15} color={colors.ink} />
                    {filterCount ? (
                      <View
                        layout={{
                          height: 18,
                          minWidth: 18,
                          alignItems: 'center',
                          justifyContent: 'center',
                          paddingHorizontal: 4,
                        }}
                        style={{ background: colors.brand, cornerRadius: 999 }}
                      >
                        <Text weight="bold" fontSize={11} color={colors.onBrand}>
                          {String(filterCount)}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                </View>
              ) : null}
            </View>
          }
        />
      )}
      <View layout={{ flex: 1 }} gestureRecognizers={desktop ? undefined : tabSwipeGestures}>
        {!desktop ? (
          <View layout={{ paddingHorizontal: pageGutter, paddingBottom: 12 }}>
            <SwipeTabBar options={tabOptions} value={tab} onChange={setTab} />
          </View>
        ) : null}

        <View ref={tabContentRef} layout={{ flex: 1 }}>
          {desktop && tab === 'collections' && custom.length ? (
            <PosterGridList
              items={collectionItems}
              topPadding={4}
              bottomPadding={contentBottomPadding}
              onPress={(title) => openCollection(title.id)}
            />
          ) : tab === 'collections' ? (
            <PullToRefresh
              onRefresh={handleRefresh}
              enabled={!sheet && !createOpen}
              indicatorTop={8}
            >
              <ScrollView
                onScroll={onDockScroll}
                layout={{ flex: 1 }}
                contentInsetAdjustmentBehavior="never"
                showsVerticalScrollIndicator={desktop}
              >
                <ScrollViewContent layout={{ paddingBottom: contentBottomPadding }}>
                  {custom.length ? (
                    <View layout={{ paddingHorizontal: pageGutter, gap: 12 }}>
                      <SettingsGroup>
                        {custom.slice(0, collectionLimit).map((entry) => (
                          <Pressable
                            key={entry.id}
                            onPress={() => openCollection(entry.id)}
                            layout={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 12,
                              paddingHorizontal: 14,
                              paddingVertical: 12,
                            }}
                            style={{ background: colors.surface, cornerRadius: 6 }}
                          >
                            {entry.cover ? (
                              <Poster title={entry.cover} width={44} height={64} radius={8} />
                            ) : entry.poster ? (
                              <View
                                layout={{ width: 44, height: 64, overflow: 'hidden' }}
                                style={{ cornerRadius: 8 }}
                              >
                                <ArtworkImage url={entry.poster} />
                              </View>
                            ) : (
                              <View
                                layout={{
                                  width: 44,
                                  height: 64,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                                style={{ background: colors.elevated, cornerRadius: 8 }}
                              >
                                <Icon source={folderIcon} size={20} color={colors.muted} />
                              </View>
                            )}
                            <View layout={{ flex: 1, gap: 2 }}>
                              <Text
                                weight="bold"
                                fontSize={15}
                                color={colors.ink}
                                numberOfLines={1}
                              >
                                {entry.name}
                              </Text>
                              <Text weight="regular" fontSize={12} color={colors.muted}>
                                {`${entry.count} ${entry.count === 1 ? 'title' : 'titles'} · ${entry.automatic ? 'TMDB' : 'Custom'}`}
                              </Text>
                            </View>
                            <Icon source={chevronRight} size={18} color={colors.muted} />
                          </Pressable>
                        ))}
                      </SettingsGroup>
                      {collectionLimit < custom.length ? (
                        <Pressable
                          onPress={() => setCollectionLimit((count) => count + 20)}
                          haptic="selection"
                          layout={{
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 14,
                            borderWidth: metrics.hairline,
                          }}
                          style={{
                            background: colors.surface,
                            borderColor: colors.line,
                            cornerRadius: 999,
                          }}
                        >
                          <Text weight="medium" fontSize={13} color={colors.ink}>
                            Show more collections
                          </Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        onPress={() => setCreateOpen(true)}
                        haptic="light"
                        layout={{
                          alignSelf: 'stretch',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          padding: 14,
                          borderWidth: metrics.hairline,
                        }}
                        style={{
                          background: colors.elevated,
                          borderColor: colors.line,
                          cornerRadius: 999,
                        }}
                      >
                        <Icon source={plusIcon} size={16} color={colors.ink} />
                        <Text weight="bold" fontSize={14} color={colors.ink}>
                          New collection
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View
                      layout={{ paddingHorizontal: pageGutter, paddingTop: 8, minHeight: 390 }}
                    >
                      <EmptyState
                        icon={collectionsIcon}
                        title="No collections yet"
                        message="TMDB collections appear automatically. Create your own to group titles."
                        action={{ label: 'Create collection', onPress: () => setCreateOpen(true) }}
                      />
                    </View>
                  )}
                </ScrollViewContent>
              </ScrollView>
            </PullToRefresh>
          ) : gridItems.length ? (
            <PosterGridList
              onScroll={onDockScroll}
              items={gridItems}
              listMode={listMode}
              wide={history}
              resetKey={gridResetKey}
              onVisibleItemsChange={handleVisibleItems}
              topPadding={4}
              bottomPadding={contentBottomPadding}
              onRefresh={handleRefresh}
              refreshIndicatorTop={8}
              onPress={history ? (title) => play(title) : open}
              onLongPress={(title) => setContextTarget({ title })}
            />
          ) : (
            <PullToRefresh
              onRefresh={handleRefresh}
              enabled={!sheet && !createOpen}
              indicatorTop={8}
            >
              <View
                layout={{
                  flex: 1,
                  paddingHorizontal: pageGutter,
                  paddingBottom: contentBottomPadding,
                }}
              >
                <EmptyState
                  icon={tab === 'local' ? folderIcon : filmIcon}
                  title={
                    filterCount
                      ? 'No titles match this filter'
                      : preferences.familyLevel !== 'off' && catalog.length
                        ? familyRatingsLoading
                          ? 'Checking age ratings…'
                          : 'Hidden by Kids & family'
                        : tab === 'local'
                          ? 'No local titles yet'
                          : 'Your library is empty'
                  }
                  message={
                    filterCount
                      ? 'Clear the filters to see every title again.'
                      : preferences.familyLevel !== 'off' && catalog.length
                        ? familyRatingsLoading
                          ? 'Fetching maturity ratings for your library.'
                          : 'Titles in your library are above the current limit or unrated.'
                        : tab === 'local'
                          ? 'Local files added from your device folders will appear here.'
                          : 'Add a media folder and Flux will bring your movies and shows together here.'
                  }
                  action={{
                    label: filterCount
                      ? 'Clear filters'
                      : preferences.familyLevel !== 'off' && catalog.length
                        ? 'Kids & family settings'
                        : 'Add media folder',
                    onPress: () => {
                      if (filterCount) {
                        setGenre(undefined)
                        setMaxRuntime(undefined)
                        setUnwatchedOnly(false)
                      } else if (preferences.familyLevel !== 'off' && catalog.length) {
                        openSettings('family')
                      } else {
                        openSettings('folders')
                      }
                    },
                  }}
                />
              </View>
            </PullToRefresh>
          )}
        </View>
      </View>

      {desktop && desktopMenu?.kind === 'sort' ? (
        <FloatingMenu
          anchor={desktopMenu.anchor}
          align="end"
          width={196}
          onClose={() => setDesktopMenu(null)}
        >
          {sortOptions.map((option) => (
            <FloatingMenuItem
              key={option.value}
              label={option.label}
              selected={sort === option.value}
              onPress={() => {
                setSort(option.value)
                setDesktopMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {desktop && desktopMenu?.kind === 'genre' ? (
        <FloatingMenu
          anchor={desktopMenu.anchor}
          align="start"
          width={208}
          persistentScrollBar
          onClose={() => setDesktopMenu(null)}
        >
          <FloatingMenuItem
            label="All genres"
            selected={!genre}
            onPress={() => {
              setGenre(undefined)
              setDesktopMenu(null)
            }}
          />
          {genreList.map((value) => (
            <FloatingMenuItem
              key={value}
              label={value}
              selected={genre === value}
              onPress={() => {
                setGenre(value)
                setDesktopMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {desktop && desktopMenu?.kind === 'filter' ? (
        <FloatingMenu
          anchor={desktopMenu.anchor}
          align="end"
          width={220}
          onClose={() => setDesktopMenu(null)}
        >
          <FloatingMenuItem
            label="Unwatched only"
            selected={unwatchedOnly}
            onPress={() => {
              setUnwatchedOnly((value) => !value)
              setDesktopMenu(null)
            }}
          />
          {tab !== 'shows' ? (
            <>
              <FloatingMenuItem
                label="Any runtime"
                selected={!maxRuntime}
                onPress={() => {
                  setMaxRuntime(undefined)
                  setDesktopMenu(null)
                }}
              />
              {[60, 90, 120, 150].map((value) => (
                <FloatingMenuItem
                  key={value}
                  label={`Up to ${value} min`}
                  selected={maxRuntime === value}
                  onPress={() => {
                    setMaxRuntime(value)
                    setDesktopMenu(null)
                  }}
                />
              ))}
            </>
          ) : null}
          {filterCount ? (
            <FloatingMenuItem
              label="Clear filters"
              danger
              onPress={() => {
                setGenre(undefined)
                setMaxRuntime(undefined)
                setUnwatchedOnly(false)
                setDesktopMenu(null)
              }}
            />
          ) : null}
        </FloatingMenu>
      ) : null}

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
        <SheetRow
          label="Unwatched only"
          role="switch"
          active={unwatchedOnly}
          onPress={() => setUnwatchedOnly((value) => !value)}
        />
        {filterCount ? (
          <View layout={{ paddingTop: 8 }}>
            <ActionBar>
              <PrimaryButton
                label="Clear filters"
                onPress={() => {
                  setGenre(undefined)
                  setMaxRuntime(undefined)
                  setUnwatchedOnly(false)
                  setSheet(null)
                }}
              />
            </ActionBar>
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={sheet === 'genre'}
        title="Genre"
        scrollable={genreList.length > 5}
        onClose={() => setSheet('filter')}
      >
        <View layout={{ paddingBottom: 8 }}>
          <SheetRow
            label="Any genre"
            role="radio"
            active={!genre}
            onPress={() => {
              setGenre(undefined)
              setSheet('filter')
            }}
          />
          {genreList.map((value) => (
            <SheetRow
              key={value}
              label={value}
              role="radio"
              active={genre === value}
              onPress={() => {
                setGenre(value)
                setSheet('filter')
              }}
            />
          ))}
        </View>
      </BottomSheet>

      <BottomSheet
        open={sheet === 'runtime'}
        title="Movie runtime"
        onClose={() => setSheet('filter')}
      >
        <View layout={{ paddingBottom: 8 }}>
          <SheetRow
            label="Any runtime"
            role="radio"
            active={!maxRuntime}
            onPress={() => {
              setMaxRuntime(undefined)
              setSheet('filter')
            }}
          />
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

      <BottomSheet form open={createOpen} title="New collection" onClose={() => setCreateOpen(false)}>
        <View layout={{ paddingHorizontal: desktop ? 8 : 14, paddingBottom: 10 }}>
          <View
            layout={{ minHeight: fieldHeight, justifyContent: 'center', paddingHorizontal: 14 }}
            style={{ background: desktop ? colors.elevated : colors.surface, cornerRadius: 14 }}
          >
            <TextInput
              placeholder="Collection name"
              defaultValue={collectionName}
              onBeforeTextChange={
                collectionsSynced ? ({ proposedText }) => proposedText.slice(0, 50) : undefined
              }
              onTextChanged={(change) => setCollectionName(change.text)}
              layout={{ minHeight: fieldHeight }}
            />
          </View>
        </View>
        <View layout={{ paddingHorizontal: desktop ? 8 : 14, paddingBottom: 8 }}>
          <ActionBar>
            <PrimaryButton label="Create collection" onPress={create} disabled={!collectionName.trim()} />
          </ActionBar>
        </View>
      </BottomSheet>
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
