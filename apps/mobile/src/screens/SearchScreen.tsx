import { desktopGap, desktopGutter, metrics } from '@/layout-metrics'
import { usePosterGrid } from '@/responsive'
import { fetchOnlineTrending, searchOnline } from '@/online'
import { queryKeys } from '@/query'
import { useQuery } from '@tanstack/react-query'
import {
  Keyboard,
  List,
  ScrollView,
  ScrollViewContent,
  View,
  ListDataSource,
  useKeyboardInset,
  useSafeAreaInsets,
  type ListItem,
  type ListRenderers,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import searchIcon from '@/assets/icons/search.svg'
import { SecondaryButton } from '@/components/Buttons'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { EmptyState } from '@/components/EmptyState'
import {
  CardText,
  CARD_META_LINE_HEIGHT,
  CARD_META_SIZE,
  GRID_GAP,
  GridCard,
  warmTitleArt,
} from '@/components/MediaCard'
import { Poster } from '@/components/Poster'
import { SearchField } from '@/ui'
import { Pressable } from '@/components/Pressable'
import { PullToRefresh } from '@/components/PullToRefresh'
import { TabHeader } from '@/components/Screen'
import { Text } from '@/components/Text'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { episodeName, getTitle, type Episode, type Title } from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { searchServer } from '@/server/catalog'
import { useLabEnabled } from '@/labs'
import { useApp, usePlaybackProgress } from '@/state'
import { tabBarHeight, useDockScroll, useTabSwitcher } from '@/tab-context'
import { desktop } from '@/desktop'
import { useColors } from '@/theme'

const gutter = desktop ? desktopGutter : metrics.gutter

type Stack = StackNavigationProp<RootStackParamList>

function SectionTitle({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text
      weight="bold"
      fontSize={16}
      lineHeight={22}
      color={colors.ink}
      layout={{ paddingHorizontal: gutter }}
    >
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
  const protectedEpisode = useLabEnabled('spoilers') && Boolean(episode) && !watched
  const facts = episode
    ? `${title.name} • S${episode.season} E${episode.episode}`
    : [
        title.certification,
        title.year ? String(title.year) : '',
        title.runtime ? `${title.runtime}min` : '',
      ]
        .filter(Boolean)
        .join(' • ')
  return (
    <View layout={{ paddingHorizontal: gutter, paddingBottom: 8 }}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        longHaptic="longPress"
        layout={{ flexDirection: 'row', gap: 12, padding: 10, borderWidth: metrics.hairline }}
        style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 16 }}
        pressScale={0.98}
      >
        <Poster
          title={title}
          path={episode?.stillPath}
          obscured={protectedEpisode}
          width={episode ? 116 : 64}
          aspectRatio={episode ? 16 / 9 : 2 / 3}
          radius={10}
          online={title.source === 'online'}
          watched={watched && !episode}
        />
        <View layout={{ flex: 1, gap: 3, paddingTop: 1 }}>
          <CardText
            title={
              protectedEpisode ? `Episode ${episode?.episode}` : episode ? episode.name : title.name
            }
            subtitle={facts || undefined}
          />
          {!protectedEpisode && !!(episode?.overview ?? title.overview) && (
            <Text
              weight="regular"
              fontSize={CARD_META_SIZE}
              lineHeight={CARD_META_LINE_HEIGHT}
              numberOfLines={3}
              color={colors.muted}
            >
              {episode?.overview ?? title.overview}
            </Text>
          )}
        </View>
      </Pressable>
    </View>
  )
}

type SearchCellTypes = {
  posters: { cells: SearchCellTypes['result'][]; width: number }
  section: { title: string; topPadding: number }
  result: {
    title: Title
    episode?: Episode
    watched: boolean
    onPress: () => void
    onLongPress?: () => void
  }
}

const searchRenderers: ListRenderers<SearchCellTypes> = {
  posters: ({ item }) => (
    <View
      layout={{
        flexDirection: 'row',
        gap: desktop ? desktopGap : GRID_GAP,
        paddingHorizontal: gutter,
        paddingBottom: desktop ? desktopGap : 14,
      }}
    >
      {item.data.cells.map((cell) => (
        <GridCard key={cell.title.id} width={item.data.width} {...cell} />
      ))}
    </View>
  ),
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
  return new ListDataSource<SearchCellTypes>({
    isContentEqualByType: {
      posters: (before, after) =>
        before.data.width === after.data.width &&
        before.data.cells.length === after.data.cells.length &&
        before.data.cells.every((cell, index) => {
          const next = after.data.cells[index]
          return cell.title === next?.title && cell.watched === next.watched
        }),
      section: (before, after) =>
        before.data.title === after.data.title && before.data.topPadding === after.data.topPadding,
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
  const { cardWidth, columns } = usePosterGrid('poster')
  const active = activeTab === 'search'
  const {
    preferences,
    online,
    rememberSearch,
    isHidden,
    libraryTitles: allTitles,
    libraryRoots,
    serverSession,
    isFamilyAllowed,
    refreshLibrary,
    refreshServer,
  } = useApp()
  const libraryTitles = useMemo(() => {
    const excluded = new Set(libraryRoots.filter((root) => root.settings?.excludeFromSearch).map((root) => root.uri))
    return allTitles.filter((title) => !title.excludeFromSearch && !excluded.has(title.localFolder?.rootUri ?? ''))
  }, [allTitles, libraryRoots])
  const { progress, progressFor, isEpisodeWatched } = usePlaybackProgress()
  const serverEnabled = preferences.source !== 'device'
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [serverEpisodes, setServerEpisodes] = useState<Array<{ title: Title; episode: Episode }>>(
    [],
  )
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

  const discover = active && online && preferences.metadataEnabled
  const term = query.trim()
  const catalog = useQuery({
    queryKey: term
      ? [
          ...queryKeys.onlineSearch(debouncedQuery, 'all', preferences.metadataLanguage),
          preferences.familyLevel,
          preferences.familyRegion,
        ]
      : queryKeys.onlineTrending(
          preferences.metadataLanguage,
          preferences.familyLevel,
          preferences.familyRegion,
        ),
    queryFn: ({ signal }) =>
      term
        ? searchOnline(debouncedQuery, undefined, signal, preferences.familyLevel)
        : fetchOnlineTrending(false, preferences.familyLevel),
    enabled: discover && term === debouncedQuery,
    retry: false,
  })
  const suggestions = useMemo(() => {
    if (!discover || term !== debouncedQuery) return []
    const seen = new Set(allTitles.filter((t) => t.tmdbId).map((t) => t.kind + ':' + t.tmdbId))
    return (catalog.data ?? []).filter((title) => {
      const key = title.kind + ':' + title.tmdbId
      if (seen.has(key) || isHidden(title.id) || !isFamilyAllowed(title)) return false
      seen.add(key)
      return true
    })
  }, [discover, term, debouncedQuery, allTitles, catalog.data, isHidden, isFamilyAllowed])
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle
      ? libraryTitles.filter(
          (title) =>
            !isHidden(title.id) &&
            isFamilyAllowed(title) &&
            [title.name, title.director, ...title.genres, ...title.cast].some((value) =>
              value.toLowerCase().includes(needle),
            ),
        )
      : []
  }, [query, libraryTitles, isHidden, isFamilyAllowed])
  const episodeResults = useMemo(
    () =>
      serverEnabled
        ? serverEpisodes.filter(({ title }) => !isHidden(title.id) && isFamilyAllowed(title))
        : [],
    [serverEnabled, serverEpisodes, isHidden, isFamilyAllowed],
  )
  const visible = useMemo(
    () => libraryTitles.filter((title) => !isHidden(title.id) && isFamilyAllowed(title)),
    [libraryTitles, isHidden, isFamilyAllowed],
  )
  const protect = useLabEnabled('spoilers')
  const continueItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const [id, entry] of Object.entries(progress)) {
      const title = getTitle(id)
      if (
        !title ||
        isHidden(id) ||
        !isFamilyAllowed(title) ||
        !libraryTitles.some((item) => item.id === id)
      )
        continue
      if (!entry || entry.position <= 0 || entry.position / entry.duration >= 0.95) continue
      const shownEpisode =
        title.kind === 'series' &&
        entry.season &&
        entry.episode &&
        !(protect && !isEpisodeWatched(title.id, entry.season, entry.episode))
          ? episodeName(title, entry.season, entry.episode)
          : undefined
      const label =
        title.kind === 'series' && entry.season && entry.episode
          ? `S${entry.season} E${entry.episode}${shownEpisode === undefined ? '' : ' · ' + shownEpisode}`
          : title.year
            ? `Movie · ${title.year}`
            : 'Movie'
      items.push({
        title,
        label,
        progress: entry.position / entry.duration,
        remaining: entry.duration - entry.position,
        episodeName: shownEpisode,
        action: 'play',
        season: entry.season,
        episode: entry.episode,
      })
    }
    return items
  }, [progress, libraryTitles, isHidden, isFamilyAllowed, protect, isEpisodeWatched])

  const open = (title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    warmTitleArt(title)
    rememberSearch(query || title.name)
    navigation.navigate('Title', { id: title.id })
  }
  const play = (title: Title, season?: number, episode?: number) => {
    void Keyboard.dismiss().catch(() => {})
    navigation.navigate('Player', { id: title.id, season, episode })
  }
  const openRef = useRef(open)
  openRef.current = open
  const playRef = useRef(play)
  playRef.current = play
  const longPressRef = useRef((title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    setContextTarget({ title })
  })
  longPressRef.current = (title: Title) => {
    void Keyboard.dismiss().catch(() => {})
    setContextTarget({ title })
  }

  const [searchSource] = useState(createSearchSource)
  const searchListItems = useMemo<ListItem<SearchCellTypes>[]>(() => {
    const list: ListItem<SearchCellTypes>[] = []
    if (results.length) {
      list.push({
        key: 'movies-shows',
        type: 'section',
        data: { title: 'Movies & Shows', topPadding: 0 },
      })
      const seen = new Set<string>()
      for (const title of results) {
        if (seen.has(title.id)) continue
        seen.add(title.id)
        const entry = progressFor(title.id)
        const watched = Boolean(
          entry && entry.duration > 0 && entry.position / entry.duration >= 0.95,
        )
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
      list.push({
        key: 'episodes',
        type: 'section',
        data: { title: 'Episodes', topPadding: results.length ? 8 : 0 },
      })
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
            watched: isEpisodeWatched(entry.title.id, entry.episode.season, entry.episode.episode),
            onPress: () =>
              playRef.current(entry.title, entry.episode.season, entry.episode.episode),
          },
        })
      }
    }
    if (term && suggestions.length) {
      list.push({
        key: 'discover',
        type: 'section',
        data: { title: 'Discover', topPadding: list.length ? 8 : 0 },
      })
      for (const title of suggestions)
        list.push({
          key: title.id,
          type: 'result',
          data: { title, watched: false, onPress: () => openRef.current(title) },
        })
    }
    if (columns === 3) return list
    const rows: ListItem<SearchCellTypes>[] = []
    for (const item of list) {
      if (item.type !== 'result' || item.data.episode) {
        rows.push(item)
        continue
      }
      const last = rows[rows.length - 1]
      if (last?.type === 'posters' && last.data.cells.length < columns) {
        last.data.cells.push(item.data)
      } else {
        rows.push({
          type: 'posters',
          key: 'posters-' + item.key,
          data: { cells: [item.data], width: cardWidth },
        })
      }
    }
    return rows
  }, [
    results,
    episodeResults,
    isEpisodeWatched,
    progressFor,
    term,
    suggestions,
    columns,
    cardWidth,
  ])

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

  const searching = term.length > 0
  const onDockScroll = useDockScroll(
    'search',
    searching && !searchListItems.length ? 'empty' : 'query:' + term,
  )
  const finding = discover && (term !== debouncedQuery || catalog.isFetching)
  const goHome = () => showTab('home')
  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (preferences.source !== 'server') tasks.push(refreshLibrary())
    if (serverEnabled) tasks.push(refreshServer())
    await Promise.allSettled(tasks)
  }, [preferences.source, refreshLibrary, refreshServer, serverEnabled])

  useEffect(() => {
    if (desktop) {
      const timer = setTimeout(() => inputRef.current?.focus(), 60)
      return () => clearTimeout(timer)
    }
  }, [])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {desktop ? (
        <View layout={{ paddingHorizontal: gutter, paddingTop: 12, paddingBottom: 10 }}>
          <Text weight="bold" fontSize={22} lineHeight={28} color={colors.ink}>
            Search
          </Text>
        </View>
      ) : (
        <TabHeader title="Search" onBack={goHome} />
      )}
      <View
        layout={{
          width: '100%',
          alignSelf: 'center',
          maxWidth: desktop ? undefined : 720,
          paddingHorizontal: gutter,
          paddingBottom: 14,
        }}
      >
        <SearchField
          inputRef={inputRef}
          placeholder="Movies, shows and episodes"
          onChange={updateQuery}
          clearable={query.length > 0}
        />
      </View>
      {searching ? (
        searchListItems.length ? (
          <List
            onScroll={onDockScroll}
            layout={{ flex: 1 }}
            estimatedItemSize={114}
            dataSource={searchSource}
            renderers={searchRenderers}
            contentPadding={{ top: 4, bottom: desktop ? 36 : insets.bottom + keyboardInset + tabBarHeight + 40 }}
            showsVerticalScrollIndicator={desktop}
          />
        ) : (
          <View layout={{ height: 320 }}>
            <EmptyState
              icon={searchIcon}
              title={
                finding
                  ? 'Searching…'
                  : catalog.isError && discover
                    ? 'Discovery unavailable'
                    : 'No results'
              }
              message={
                finding
                  ? ''
                  : catalog.isError && discover
                    ? 'Try again or search your library.'
                    : preferences.familyLevel !== 'off'
                      ? `Nothing matched “${query.trim()}”. Some titles may be hidden by Kids & family mode.`
                      : `Nothing matched “${query.trim()}”. Try a different title or episode.`
              }
            />
          </View>
        )
      ) : (
        <PullToRefresh onRefresh={handleRefresh} enabled={!contextTarget} indicatorTop={8}>
          <ScrollView
            onScroll={onDockScroll}
            layout={{ flex: 1 }}
            contentInsetAdjustmentBehavior="never"
            showsVerticalScrollIndicator={desktop}
          >
            <ScrollViewContent
              layout={{
                paddingTop: 8,
                paddingBottom: desktop ? 36 : insets.bottom + keyboardInset + tabBarHeight + 40,
                gap: 22,
              }}
            >
              {continueItems.length ? (
                <CatalogRow
                  title="Continue Watching"
                  items={continueItems}
                  variant="continue"
                  continueWatching
                  onOpen={open}
                  onPlay={play}
                  onLongPress={(item) =>
                    setContextTarget({
                      title: item.title,
                      continueWatching: true,
                      onPlay: () => play(item.title, item.season, item.episode),
                    })
                  }
                />
              ) : null}

              {suggestions.length ? (
                <CatalogRow
                  title="Trending today"
                  items={suggestions.map((title) => ({ title }))}
                  onOpen={open}
                />
              ) : null}
              {visible.length ? (
                <View layout={{ gap: 12 }}>
                  <SectionTitle>Your library</SectionTitle>
                  <View
                    layout={{
                      paddingHorizontal: gutter,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      columnGap: desktop ? desktopGap : GRID_GAP,
                      rowGap: desktop ? desktopGap : 14,
                    }}
                  >
                    {visible.slice(0, 21).map((title) => (
                      <GridCard
                        key={title.id}
                        title={title}
                        width={cardWidth}
                        progress={
                          progressFor(title.id)
                            ? progressFor(title.id)!.position / progressFor(title.id)!.duration
                            : undefined
                        }
                        onPress={() => open(title)}
                        onLongPress={() => setContextTarget({ title })}
                      />
                    ))}
                  </View>
                  {visible.length > 21 ? (
                    <View layout={{ paddingHorizontal: gutter }}>
                      <SecondaryButton
                        label="Browse all in Libraries"
                        onPress={() => showTab('libraries')}
                      />
                    </View>
                  ) : null}
                </View>
              ) : !suggestions.length ? (
                <EmptyState
                  icon={searchIcon}
                  title={catalog.isFetching ? 'Finding titles…' : 'No titles available'}
                  message={
                    discover
                      ? 'Search for a movie or show.'
                      : 'Add a folder or connect a server to browse your library.'
                  }
                />
              ) : null}
            </ScrollViewContent>
          </ScrollView>
        </PullToRefresh>
      )}
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
