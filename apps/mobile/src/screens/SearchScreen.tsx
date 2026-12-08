import { useQuery } from '@tanstack/react-query'
import {
  Keyboard,
  List,
  ScrollView,
  ScrollViewContent,
  TextInput,
  View,
  createListDataSource,
  useKeyboardInset,
  useSafeAreaInsets,
  type ListItem,
  type ListRenderers,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import closeIcon from '@/assets/icons/close.svg'
import searchIcon from '@/assets/icons/search.svg'
import { SecondaryButton } from '@/components/Buttons'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { CardText, CARD_META_LINE_HEIGHT, CARD_META_SIZE, GRID_GAP, GridCard, useGridCardWidth, warmTitleArt } from '@/components/MediaCard'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { PullToRefresh } from '@/components/PullToRefresh'
import { TabHeader } from '@/components/Screen'
import { LibraryGridSkeleton, SearchRowsSkeleton } from '@/components/Skeleton'
import { Text } from '@/components/Text'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import {
  episodeName,
  getTitle,
  type Episode,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { cachedOnlineHome, fetchOnlineTrending, getMetadataPreferences, searchOnline } from '@/online'
import { queryClient, queryKeys } from '@/query'
import { searchServer } from '@/server/catalog'
import { useApp, usePlaybackProgress } from '@/state'
import { useTabSwitcher } from '@/tab-context'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

function SectionTitle({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text weight="bold" fontSize={16} lineHeight={22} color={colors.ink} layout={{ paddingHorizontal: 20 }}>
      {children}
    </Text>
  )
}

function SearchResultRow({
  title,
  episode,
  watched,
  onPress,
  onLongPress,
}: {
  title: Title
  episode?: Episode
  watched: boolean
  onPress: () => void
  onLongPress?: () => void
}) {
  const colors = useColors()
  const facts = episode
    ? `${title.name} • S${episode.season} E${episode.episode}`
    : [title.certification, title.year ? String(title.year) : '', title.runtime ? `${title.runtime}min` : ''].filter(Boolean).join(' • ')
  return (
    <View layout={{ paddingHorizontal: 20, paddingBottom: 8 }}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        longHaptic="longPress"
        layout={{ flexDirection: 'row', gap: 14, padding: 10, borderWidth: 0.5 }}
        style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 18 }}
        pressScale={0.98}
      >
        <Poster
          title={title}
          path={episode?.stillPath}
          width={episode ? 132 : 88}
          aspectRatio={episode ? 16 / 9 : 2 / 3}
          radius={10}
          online={title.source === 'online'}
          watched={watched && !episode}
        />
        <View layout={{ flex: 1, gap: 4, paddingTop: 2 }}>
          <CardText title={episode ? episode.name : title.name} subtitle={facts || undefined} />
          {!!(episode?.overview ?? title.overview) && (
            <Text weight="regular" fontSize={CARD_META_SIZE} lineHeight={CARD_META_LINE_HEIGHT} numberOfLines={3} color={colors.muted}>
              {episode?.overview ?? title.overview}
            </Text>
          )}
        </View>
      </Pressable>
    </View>
  )
}

type SearchCellTypes = {
  section: { title: string; topPadding: number }
  result: { title: Title; episode?: Episode; watched: boolean; onPress: () => void; onLongPress?: () => void }
}

const searchRenderers: ListRenderers<SearchCellTypes> = {
  section: ({ item }) => (
    <View layout={{ paddingTop: item.data.topPadding, paddingBottom: 2 }}>
      <SectionTitle>{item.data.title}</SectionTitle>
    </View>
  ),
  result: ({ item }) => (
    <SearchResultRow
      title={item.data.title}
      episode={item.data.episode}
      watched={item.data.watched}
      onPress={item.data.onPress}
      onLongPress={item.data.onLongPress}
    />
  ),
}

function createSearchSource() {
  return createListDataSource<SearchCellTypes>({
    isContentEqualByType: {
      section: (before, after) =>
        before.data.title === after.data.title &&
        before.data.topPadding === after.data.topPadding,
      result: (before, after) => {
        const a = before.data
        const b = after.data
        return (
          a.title.id === b.title.id &&
          a.title.name === b.title.name &&
          a.title.year === b.title.year &&
          a.title.runtime === b.title.runtime &&
          a.title.certification === b.title.certification &&
          a.title.overview === b.title.overview &&
          a.title.posterPath === b.title.posterPath &&
          a.title.backdropPath === b.title.backdropPath &&
          a.title.source === b.title.source &&
          a.episode?.id === b.episode?.id &&
          a.episode?.name === b.episode?.name &&
          a.episode?.overview === b.episode?.overview &&
          a.episode?.stillPath === b.episode?.stillPath &&
          a.episode?.season === b.episode?.season &&
          a.episode?.episode === b.episode?.episode &&
          a.watched === b.watched
        )
      },
    },
  })
}

export function SearchScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const { activeTab, showTab } = useTabSwitcher()
  const cardWidth = useGridCardWidth()
  const active = activeTab === 'search'
  const { preferences, online, rememberSearch, isHidden, libraryTitles, serverSession, onlineCatalogRevision, isFamilyAllowed, refreshLibrary, refreshServer } = useApp()
  const { progress, progressFor } = usePlaybackProgress()
  const { language } = getMetadataPreferences()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const localEnabled = preferences.mode !== 'online' && preferences.source !== 'online'
  const serverEnabled = localEnabled && preferences.source !== 'device'
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [serverEpisodes, setServerEpisodes] = useState<Array<{ title: Title; episode: Episode }>>([])
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)
  const inputRef = useRef<TextInputRef>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setDebouncedQuery('')
      return
    }
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 280)
    return () => clearTimeout(timer)
  }, [query])

  const trendingQuery = useQuery({
    queryKey: queryKeys.onlineTrending(language),
    queryFn: () => fetchOnlineTrending(),
    enabled: active && onlineEnabled && online,
    initialData: () => (onlineEnabled ? cachedOnlineHome()?.rows.find((row) => row.key === 'trending-day')?.items : undefined),
    staleTime: 5 * 60_000,
  })
  const onlineTrending = onlineEnabled ? (trendingQuery.data ?? []) : []
  const trendingLoading = active && onlineEnabled && online && !onlineTrending.length && trendingQuery.isPending

  const searchQuery = useQuery({
    queryKey: queryKeys.onlineSearch(debouncedQuery, 'all', language),
    queryFn: ({ signal }) => searchOnline(debouncedQuery, undefined, signal),
    enabled: active && onlineEnabled && online && debouncedQuery.length > 0,
    staleTime: 5 * 60_000,
  })
  const onlineResults = debouncedQuery ? (searchQuery.data ?? []) : []
  const onlineLoading = Boolean(query.trim()) && onlineEnabled && online && (debouncedQuery !== query.trim() || searchQuery.isPending)

  useEffect(() => {
    if (!active) return
    const trimmed = debouncedQuery
    if (!serverEnabled || !serverSession || !trimmed) {
      setServerEpisodes([])
      return
    }
    let live = true
    void searchServer(serverSession, trimmed)
      .then((value) => {
        if (live) setServerEpisodes(value.episodes)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [active, debouncedQuery, serverSession, serverEnabled])

  const localResults = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle ? libraryTitles.filter((title) => !isHidden(title.id) && isFamilyAllowed(title) &&
      [title.name, title.director, ...title.genres, ...title.cast].some((value) => value.toLowerCase().includes(needle))) : []
  }, [query, libraryTitles, isHidden, isFamilyAllowed])
  const results = useMemo(() => {
    const seen = new Set(localResults.map((title) => `${title.kind}:${title.tmdbId}`))
    return [
      ...localResults,
      ...(onlineEnabled ? onlineResults : []).filter((title) => {
        const key = `${title.kind}:${title.tmdbId}`
        if (seen.has(key) || isHidden(title.id) || !isFamilyAllowed(title)) return false
        seen.add(key)
        return true
      }),
    ]
  }, [localResults, onlineResults, isHidden, isFamilyAllowed, onlineEnabled])
  const episodeResults = useMemo(() => serverEnabled ? serverEpisodes
    .filter(({ title }) => !isHidden(title.id) && isFamilyAllowed(title)) : [],
  [serverEnabled, serverEpisodes, isHidden, isFamilyAllowed])
  const visible = useMemo(() => libraryTitles.filter((title) => !isHidden(title.id) && isFamilyAllowed(title)),
    [libraryTitles, isHidden, isFamilyAllowed])
  const trending = useMemo(
    () => (onlineTrending.length
      ? onlineTrending
      : [...visible].sort((a, b) => b.rating - a.rating).slice(0, 12)
    ).map((title) => ({ title })),
    [visible, onlineTrending],
  )
  const continueItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const [id, entry] of Object.entries(progress)) {
      const title = getTitle(id)
      if (!title || isHidden(id) || !isFamilyAllowed(title) || (title.source === 'online' ? !onlineEnabled : !libraryTitles.some((item) => item.id === id))) continue
      if (!entry || entry.position <= 0 || entry.position / entry.duration >= 0.95) continue
      const label = title.kind === 'series' && entry.season && entry.episode
        ? `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`
        : title.year ? `Movie · ${title.year}` : 'Movie'
      items.push({ title, label, progress: entry.position / entry.duration, action: 'play' })
    }
    return items
  }, [progress, libraryTitles, onlineCatalogRevision, onlineEnabled, isHidden, isFamilyAllowed])

  const open = (title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    warmTitleArt(title)
    rememberSearch(query || title.name)
    navigation.navigate('Title', { id: title.id })
  }
  const play = (title: Title, season?: number, episode?: number) => {
    void Keyboard.dismiss().catch(() => {})
    if (title.source === 'online') navigation.navigate('RemotePlayer', { id: title.id, season, episode })
    else navigation.navigate('Player', { id: title.id, season, episode })
  }
  const openRef = useRef(open)
  openRef.current = open
  const playRef = useRef(play)
  playRef.current = play
  const longPressRef = useRef((title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    setContextTarget({ title, onPlay: () => playRef.current(title) })
  })
  longPressRef.current = (title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    setContextTarget({ title, onPlay: () => playRef.current(title) })
  }

  const [searchSource] = useState(createSearchSource)
  const searchListItems = useMemo<ListItem<SearchCellTypes>[]>(() => {
    const list: ListItem<SearchCellTypes>[] = []
    if (results.length) {
      list.push({ key: 'movies-shows', type: 'section', data: { title: 'Movies & Shows', topPadding: 0 } })
      const seen = new Set<string>()
      for (const title of results) {
        if (seen.has(title.id)) continue
        seen.add(title.id)
        const entry = progressFor(title.id)
        const watched = Boolean(entry && entry.duration > 0 && entry.position / entry.duration >= 0.95)
        list.push({
          key: `title-${title.id}`,
          type: 'result',
          data: {
            title,
            watched,
            onPress: () => openRef.current(title),
            onLongPress: () => longPressRef.current(title),
          },
        })
      }
    }
    if (episodeResults.length) {
      list.push({ key: 'episodes', type: 'section', data: { title: 'Episodes', topPadding: results.length ? 8 : 0 } })
      const seenEp = new Set<string>()
      for (const entry of episodeResults) {
        if (seenEp.has(entry.episode.id)) continue
        seenEp.add(entry.episode.id)
        list.push({
          key: `ep-${entry.episode.id}`,
          type: 'result',
          data: {
            title: entry.title,
            episode: entry.episode,
            watched: false,
            onPress: () => playRef.current(entry.title, entry.episode.season, entry.episode.episode),
          },
        })
      }
    }
    return list
  }, [results, episodeResults, progressFor])

  useEffect(() => {
    searchSource.replaceData(searchListItems)
  }, [searchListItems, searchSource])

  useEffect(() => () => searchSource.release(), [searchSource])

  const updateQuery = (text: string) => {
    if (text.trim() !== query.trim()) {
      setServerEpisodes([])
    }
    setQuery(text)
  }

  const searching = query.trim().length > 0
  const goHome = () => showTab('home')
  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (onlineEnabled && online) {
      tasks.push(
        fetchOnlineTrending(true).then((fresh) => {
          queryClient.setQueryData(queryKeys.onlineTrending(language), fresh)
        }),
      )
    }
    if (localEnabled && preferences.source !== 'server') tasks.push(refreshLibrary())
    if (serverEnabled) tasks.push(refreshServer())
    await Promise.allSettled(tasks)
  }, [language, localEnabled, online, onlineEnabled, preferences.source, refreshLibrary, refreshServer, serverEnabled])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Search" onBack={goHome} />
      <View layout={{ paddingHorizontal: 20, paddingBottom: 14 }}>
        <View
          layout={{
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingLeft: 16,
            paddingRight: 12,
          }}
          style={{ background: colors.surface, cornerRadius: 999 }}
        >
          <Icon source={searchIcon} size={18} color={colors.muted} />
          <TextInput
            ref={inputRef}
            placeholder={onlineEnabled && localEnabled ? 'Your library or the online catalog' : onlineEnabled ? 'Search the online catalog' : 'Movies, shows and episodes'}
            onTextChanged={(change) => updateQuery(change.text)}
            layout={{ minHeight: 52, flex: 1 }}
          />
          {searching ? (
            <Pressable
              onPress={() => {
                inputRef.current?.setText('')
                updateQuery('')
              }}
              haptic="light"
              layout={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.hover, cornerRadius: 999 }}
            >
              <Icon source={closeIcon} size={15} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {searching ? (
        onlineLoading && !results.length && !episodeResults.length ? (
          <View layout={{ flex: 1, paddingTop: 4 }}>
            <SearchRowsSkeleton rows={3} />
          </View>
        ) : searchListItems.length ? (
          <List
            layout={{ flex: 1 }}
            estimatedItemSize={152}
            dataSource={searchSource}
            renderers={searchRenderers}
            contentPadding={{ top: 4, bottom: insets.bottom + keyboardInset + 96 }}
            showsVerticalScrollIndicator={false}
          />
        ) : (
          <View layout={{ height: 320 }}>
            <EmptyState
              icon={searchIcon}
              title="No results"
              message={preferences.familyLevel !== 'off'
                ? `Nothing matched “${query.trim()}”. Some titles may be hidden by Kids & family mode.`
                : `Nothing matched “${query.trim()}”. Try a different title or episode.`}
            />
          </View>
        )
      ) : (
        <PullToRefresh onRefresh={handleRefresh} enabled={!contextTarget} indicatorTop={8}>
          <ScrollView
            layout={{ flex: 1 }}
            contentInsetAdjustmentBehavior="never"
            showsVerticalScrollIndicator={false}
          >
          <ScrollViewContent
            layout={{
              paddingTop: 8,
              paddingBottom: insets.bottom + keyboardInset + 96,
              gap: 22,
            }}
          >
            {localEnabled ? (
              <>
                {continueItems.length ? (
                  <CatalogRow
                    title="Continue Watching"
                    items={continueItems}
                    variant="continue"
                    continueWatching
                    onOpen={open}
                    onPlay={play}
                    onLongPress={(item) => setContextTarget({ title: item.title, continueWatching: true, onPlay: () => play(item.title, item.season, item.episode) })}
                  />
                ) : null}

                <View layout={{ gap: 12 }}>
                  <SectionTitle>Your library</SectionTitle>
                  <View
                    layout={{
                      paddingHorizontal: 20,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      columnGap: GRID_GAP,
                      rowGap: 14,
                    }}
                  >
                    {visible.slice(0, 21).map((title) => (
                      <GridCard
                        key={title.id}
                        title={title}
                        width={cardWidth}
                        progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                        online={title.source === 'online'}
                        onPress={() => open(title)}
                        onLongPress={() => setContextTarget({ title, onPlay: () => play(title) })}
                      />
                    ))}
                  </View>
                  {visible.length > 21 ? (
                    <View layout={{ paddingHorizontal: 20 }}>
                      <SecondaryButton label="Browse all in Libraries" onPress={() => showTab('libraries')} />
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}

            {onlineEnabled ? (
              <View layout={{ gap: 12 }}>
                <SectionTitle>Trending today</SectionTitle>
                {trendingLoading && !onlineTrending.length ? (
                  <LibraryGridSkeleton count={6} />
                ) : trending.length ? (
                  <View
                    layout={{
                      paddingHorizontal: 20,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      columnGap: GRID_GAP,
                      rowGap: 14,
                    }}
                  >
                    {trending.map((entry) => (
                      <GridCard
                        key={entry.title.id}
                        title={entry.title}
                        width={cardWidth}
                        online={entry.title.source === 'online'}
                        onPress={() => open(entry.title)}
                        onLongPress={() => setContextTarget({ title: entry.title, onPlay: () => play(entry.title) })}
                      />
                    ))}
                  </View>
                ) : (
                  <Text weight="regular" fontSize={14} color={colors.muted} layout={{ paddingHorizontal: 20 }}>
                    Nothing is trending right now. Try again in a moment.
                  </Text>
                )}
              </View>
            ) : null}
          </ScrollViewContent>
          </ScrollView>
        </PullToRefresh>
      )}
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
