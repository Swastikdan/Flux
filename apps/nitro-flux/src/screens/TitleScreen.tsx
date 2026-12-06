import { Linking } from 'nitro-ui-core'
import {
  List,
  PanGestureRecognizer,
  View,
  createListDataSource,
  useSafeAreaInsets,
  type ListItem,
  type ListRenderers,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import arrowUpDownIcon from '@/assets/icons/arrow-up-down.svg'
import bookmarkIcon from '@/assets/icons/bookmark.svg'
import checkIcon from '@/assets/icons/check.svg'
import chevronDownIcon from '@/assets/icons/chevron-down.svg'
import collectionsIcon from '@/assets/icons/collections.svg'
import eyeIcon from '@/assets/icons/eye.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import closeIcon from '@/assets/icons/close.svg'
import filmIcon from '@/assets/icons/film.svg'
import globeIcon from '@/assets/icons/globe.svg'
import moreIcon from '@/assets/icons/more.svg'
import playIcon from '@/assets/icons/play.svg'
import searchIcon from '@/assets/icons/search.svg'
import starIcon from '@/assets/icons/star.svg'
import trashIcon from '@/assets/icons/trash.svg'
import { BottomSheet } from '@/components/BottomSheet'
import { CircleButton, PrimaryButton } from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { anchorOf, FloatingMenu, FloatingMenuItem, type MenuAnchor } from '@/components/FloatingMenu'
import { ArtworkImage, TitleLogo } from '@/components/ArtworkImage'
import { Icon } from '@/components/Icon'
import { GridCard } from '@/components/MediaCard'
import { Poster } from '@/components/Poster'
import { SkeletonBlock } from '@/components/Skeleton'
import { Pressable } from '@/components/Pressable'
import { useTabSwipe } from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import { TopFade } from '@/components/TopFade'
import { TitleSkeleton } from '@/components/TitleSkeleton'
import {
  episodeName,
  episodesFor,
  getTitle,
  relatedTitles,
  mediaKey,
  registerOnlineTitle,
  titleHasFile,
  uniqueTitles,
  totalEpisodes,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { fetchOnlineRecommendations, loadOnlineSeason, loadOnlineTitle, loadPersonDetails, onlineId, parseOnlineId, type PersonDetails } from '@/online'
import { cachedServerDetail, loadServerDetail } from '@/server/catalog'
import { artworkColor, backdropUrl, mixHex, posterUrl } from '@/remote-image'
import { canPlayOnline, useApp } from '@/state'
import { triggerHaptic } from '@/haptics'
import { nativeLibrary } from '@/local-library'
import { alphaColor, canvasFade, glass, gradient, rgba, useColors, minutesLabel } from '@/theme'
import { watchStatusOption, watchStatusOptions, type WatchStatus } from '@/watchlist'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type Stack = StackNavigationProp<RootStackParamList>
type DetailTab = 'episodes' | 'more' | 'details'

type TitleCellTypes = {
  header: { version: string; render: () => React.ReactNode }
  episode: {
    episode: {
      id: string
      season: number
      episode: number
      name: string
      overview: string
      runtime: number
      stillPath: string
    }
    progressValue: number
    isWatched: boolean
    selecting: boolean
    isSelected: boolean
    onRowPress?: () => void
    onRowLongPress: () => void
    onActionPress: () => void
  }
  episodesStatus: { status: 'loading' | 'retry' | 'empty'; season: number; onRetry: () => void }
  moreRow: { items: Title[]; onPress: (item: Title) => void }
  moreStatus: { loading: boolean }
  details: { version: string; render: () => React.ReactNode }
}

const titleRenderers: ListRenderers<TitleCellTypes> = {
  header: ({ item }) => item.data.render(),
  episode: ({ item }) => <EpisodeListRow data={item.data} />,
  episodesStatus: ({ item }) => <EpisodesStatusRow data={item.data} />,
  moreRow: ({ item }) => <MoreRow data={item.data} />,
  moreStatus: ({ item }) => <MoreStatusRow loading={item.data.loading} />,
  details: ({ item }) => item.data.render(),
}

function createTitleDataSource() {
  return createListDataSource<TitleCellTypes>({
    isContentEqualByType: {
      header: (a, b) => a.data.version === b.data.version,
      episode: (a, b) => {
        const x = a.data
        const y = b.data
        return (
          x.episode.id === y.episode.id &&
          x.episode.name === y.episode.name &&
          x.episode.overview === y.episode.overview &&
          x.episode.stillPath === y.episode.stillPath &&
          x.episode.runtime === y.episode.runtime &&
          x.episode.season === y.episode.season &&
          x.episode.episode === y.episode.episode &&
          x.progressValue === y.progressValue &&
          x.isWatched === y.isWatched &&
          Boolean(x.onRowPress) === Boolean(y.onRowPress) &&
          x.selecting === y.selecting &&
          x.isSelected === y.isSelected
        )
      },
      episodesStatus: (a, b) => a.data.status === b.data.status && a.data.season === b.data.season,
      moreRow: (a, b) =>
        a.data.items.length === b.data.items.length &&
        a.data.items.every((item, index) => {
          const other = b.data.items[index]
          return (
            other != null &&
            item.id === other.id &&
            item.name === other.name &&
            item.year === other.year &&
            item.posterPath === other.posterPath &&
            item.backdropPath === other.backdropPath &&
            item.source === other.source
          )
        }),
      moreStatus: (a, b) => a.data.loading === b.data.loading,
      details: (a, b) => a.data.version === b.data.version,
    },
  })
}

function EpisodeListRow({ data }: { data: TitleCellTypes['episode'] }) {
  const colors = useColors()
  const { episode, progressValue, isWatched, selecting, isSelected, onRowPress, onRowLongPress, onActionPress } = data
  return (
    <View layout={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 20, paddingBottom: 14 }}>
      <Pressable
        onPress={onRowPress}
        onLongPress={onRowLongPress}
        disabled={!onRowPress && !selecting}
        longHaptic="medium"
        layout={{ flex: 1, flexDirection: 'row', gap: 14, alignItems: 'center', paddingHorizontal: 8, paddingVertical: 12 }}
        style={{ background: selecting && isSelected ? glass.pill : 'transparent', cornerRadius: 12 }}
        pressScale={0.98}
      >
        <View layout={{ width: 148, aspectRatio: 16 / 9, overflow: 'hidden' }} style={{ cornerRadius: 8, background: colors.surface }}>
          {episode.stillPath ? (
            <ArtworkImage url={posterUrl(episode.stillPath, 'w300')} shimmer={false} recyclingKey={episode.id} />
          ) : null}
          {!selecting && onRowPress ? (
            <View isUserInteractionEnabled={false} layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
              <View layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }} style={{ background: '#FFFFFF', cornerRadius: 999 }}>
                <Icon source={playIcon} size={24} color="#000000" />
              </View>
            </View>
          ) : null}
          {!selecting ? (
            <View layout={{ position: 'absolute', top: 6, right: 6, paddingHorizontal: 6, paddingVertical: 2 }} style={{ background: 'rgba(0,0,0,0.65)', cornerRadius: 5 }}>
              <Text weight="medium" fontSize={10} color="#FFFFFF">{`${episode.runtime}:00`}</Text>
            </View>
          ) : null}
          {progressValue > 0 || isWatched ? (
            <View layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 }} style={{ background: 'rgba(255,255,255,0.18)' }}>
              <View layout={{ height: 3, width: `${isWatched ? 100 : progressValue * 100}%` }} style={{ background: '#FFFFFF' }} />
            </View>
          ) : null}
        </View>
        <View layout={{ flex: 1, gap: 6 }}>
          <Text weight="bold" fontSize={14} lineHeight={18} numberOfLines={1} color={colors.ink}>{episode.name}</Text>
          <Text weight="regular" fontSize={12} lineHeight={18} numberOfLines={2} color={colors.muted}>{episode.overview || 'No description available.'}</Text>
          <Text weight="medium" fontSize={11} color={colors.muted}>{`Episode ${episode.episode}`}</Text>
        </View>
      </Pressable>
      <Pressable
        onPress={onActionPress}
        haptic={selecting ? 'selection' : 'light'}
        pressScale={0.9}
        layout={{ width: 52, height: 52, marginRight: -7, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 0.75 }}
          style={{
            background: selecting ? (isSelected ? colors.brand : glass.surface) : (isWatched ? glass.lens : glass.pill),
            borderColor: selecting ? (isSelected ? colors.brand : glass.border) : (isWatched ? glass.borderStrong : glass.borderSoft),
            cornerRadius: 999,
          }}
        >
          {selecting
            ? (isSelected ? <Icon source={checkIcon} size={18} color={colors.onBrand} /> : null)
            : <Icon source={eyeIcon} size={18} color={isWatched ? colors.ink : colors.muted} />}
        </View>
      </Pressable>
    </View>
  )
}

function EpisodesStatusRow({ data }: { data: TitleCellTypes['episodesStatus'] }) {
  const colors = useColors()
  if (data.status === 'retry') {
    return (
      <View layout={{ paddingHorizontal: 20 }}>
        <PrimaryButton label="Retry loading episodes" onPress={data.onRetry} />
      </View>
    )
  }
  if (data.status === 'loading') {
    return (
      <View layout={{ paddingHorizontal: 20, gap: 14 }}>
        {[0, 1, 2].map((index) => (
          <View key={index} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <SkeletonBlock width={148} aspectRatio={16 / 9} />
            <View layout={{ flex: 1, gap: 8 }}>
              <SkeletonBlock width="74%" height={14} />
              <SkeletonBlock width="90%" height={11} />
              <SkeletonBlock width="55%" height={11} />
            </View>
          </View>
        ))}
      </View>
    )
  }
  return (
    <View layout={{ paddingHorizontal: 20 }}>
      <Text fontSize={13} color={colors.muted} layout={{ paddingVertical: 10 }}>No episodes available.</Text>
    </View>
  )
}

function MoreRow({ data }: { data: TitleCellTypes['moreRow'] }) {
  return (
    <View layout={{ flexDirection: 'row', columnGap: '3%', paddingHorizontal: 20, paddingBottom: 18 }}>
      {data.items.map((item) => (
        <GridCard
          key={item.id}
          title={item}
          width="31.3%"
          online={item.source === 'online'}
          onPress={() => data.onPress(item)}
        />
      ))}
    </View>
  )
}

function MoreStatusRow({ loading }: { loading: boolean }) {
  const colors = useColors()
  if (loading) {
    return (
      <View layout={{ flexDirection: 'row', columnGap: '3%', paddingHorizontal: 20 }}>
        {[0, 1, 2].map((index) => <SkeletonBlock key={index} width="31.3%" aspectRatio={2 / 3} />)}
      </View>
    )
  }
  return (
    <View layout={{ paddingHorizontal: 20 }}>
      <Text fontSize={13} color={colors.muted}>Nothing similar yet</Text>
    </View>
  )
}

export function TitleScreen({ route }: { route: { params: { id: string } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const {
    preferences,
    online,
    progressFor,
    setProgress,
    setWatchStatus,
    removeWatchlist,
    watchStatusFor,
    isHidden,
    toggleHidden,
    isFamilyAllowed,
    customCollections,
    collectionsSynced,
    serverSession,
    libraryTitles,
    localCatalogRevision,
  } = useApp()
  const [title, setTitle] = useState(() =>
    (serverSession && cachedServerDetail(serverSession, route.params.id)) || getTitle(route.params.id),
  )
  const entry = title ? progressFor(title.id) : undefined
  const [tab, setTab] = useState<DetailTab>(title?.kind === 'series' ? 'episodes' : 'more')
  const [season, setSeason] = useState(entry?.season ?? title?.seasons?.[0]?.number ?? 1)
  const [expanded, setExpanded] = useState(false)
  const [overviewOverflows, setOverviewOverflows] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [watchMenu, setWatchMenu] = useState<{ anchor: MenuAnchor; align: 'start' | 'end' } | null>(null)
  const [watched, setWatched] = useState<string[]>([])
  const [episodeSort, setEpisodeSort] = useState<'oldest' | 'newest'>('oldest')
  const [seasonMenu, setSeasonMenu] = useState<{ kind: 'season' | 'sort' | 'actions'; anchor: MenuAnchor } | null>(null)
  const seasonTrigger = useRef<ViewRef>(null)
  const sortTrigger = useRef<ViewRef>(null)
  const actionsTrigger = useRef<ViewRef>(null)
  const watchTrigger = useRef<ViewRef>(null)
  const moreTrigger = useRef<ViewRef>(null)
  const [selecting, setSelecting] = useState(false)
  const [selectedEpisodes, setSelectedEpisodes] = useState<string[]>([])
  const [selectedPerson, setSelectedPerson] = useState<CastMember | null>(null)
  const [personDetails, setPersonDetails] = useState<PersonDetails | null>(null)
  const [personLoading, setPersonLoading] = useState(false)
  const [personBioExpanded, setPersonBioExpanded] = useState(false)
  const [onlineRelated, setOnlineRelated] = useState<Title[] | null>(null)
  const wantsRecommendations = Boolean(title?.tmdbId && (title.source === 'online' || preferences.metadataEnabled))
  const [seasonFailure, setSeasonFailure] = useState<number | null>(null)
  const [seasonRetry, setSeasonRetry] = useState(0)
  const [titleLoading, setTitleLoading] = useState(() => !title && Boolean(parseOnlineId(route.params.id)))
  const [serverDetailsLoading, setServerDetailsLoading] = useState(() =>
    Boolean(serverSession && title?.source === 'server' && !title.onlineSeasonsLoaded),
  )
  const [ambient, setAmbient] = useState<string | null>(null)

  useEffect(() => {
    const next = getTitle(route.params.id)
    if (next?.source === 'local') setTitle({ ...next })
  }, [localCatalogRevision, route.params.id])

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (!parseOnlineId(route.params.id)) return
    let live = true
    void loadOnlineTitle(route.params.id)
      .then((next) => {
        if (live && next) {
          setTitle({ ...next })
          if (!current) {
            setTab(next.kind === 'series' ? 'episodes' : 'more')
            setSeason((selected) => next.seasons?.some((entry) => entry.number === selected) ? selected : next.seasons?.[0]?.number ?? selected)
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) {
          setTitleLoading(false)
        }
      })
    return () => { live = false }
  }, [route.params.id])

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (!current || current.source !== 'server') return
    if (!serverSession) {
      setServerDetailsLoading(false)
      return
    }
    let live = true
    void loadServerDetail(serverSession, current)
      .then((next) => {
        if (!live) return
        setTitle(next)
        const firstSeason = next.seasons?.[0]?.number
        if (!current.onlineSeasonsLoaded && !entry?.season && firstSeason !== undefined) {
          setSeason((selected) => next.seasons?.some((entry) => entry.number === selected) ? selected : firstSeason)
        }
      })
      .catch(() => {})
      .finally(() => { if (live) setServerDetailsLoading(false) })
    return () => { live = false }
  }, [route.params.id, serverSession])

  useEffect(() => {
    if (!title || title.source !== 'online' || title.kind !== 'series') return
    if (title.onlineSeasonsLoaded?.includes(season)) return
    setSeasonFailure(null)
    let live = true
    void loadOnlineSeason(title, season)
      .then(() => {
        const next = getTitle(title.id)
        if (live && next) setTitle({ ...next })
      })
      .catch(() => { if (live) setSeasonFailure(season) })
    return () => { live = false }
  }, [title?.id, title?.onlineSeasonsLoaded, season, seasonRetry])

  useEffect(() => {
    if (!title || !wantsRecommendations || tab !== 'more') return
    let live = true
    void fetchOnlineRecommendations(title)
      .then((items) => { if (live) setOnlineRelated(items) })
      .catch(() => { if (live) setOnlineRelated([]) })
    return () => { live = false }
  }, [title?.id, title?.tmdbId, tab, wantsRecommendations, online])

  const ambientPath = title?.posterPath || title?.backdropPath
  useEffect(() => {
    if (!ambientPath) {
      setAmbient(null)
      return
    }
    let live = true
    // Wait until the stack push transition settles before resizing/reading pixels.
    const timer = setTimeout(() => {
      void artworkColor(ambientPath).then((color) => {
        if (live) setAmbient(color)
      })
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [ambientPath])

  useEffect(() => {
    setExpanded(false)
    setOverviewOverflows(false)
  }, [route.params.id, title?.overview])

  useEffect(() => {
    setPersonBioExpanded(false)
    if (!selectedPerson) {
      setPersonDetails(null)
      setPersonLoading(false)
      return
    }
    if (!online) {
      setPersonDetails(null)
      setPersonLoading(false)
      return
    }
    let live = true
    setPersonLoading(true)
    setPersonDetails(null)
    void loadPersonDetails({ id: selectedPerson.id, name: selectedPerson.name })
      .then((details) => {
        if (live) setPersonDetails(details)
      })
      .catch(() => {
        if (live) setPersonDetails(null)
      })
      .finally(() => {
        if (live) setPersonLoading(false)
      })
    return () => { live = false }
  }, [selectedPerson?.id, selectedPerson?.name, online])

  const detailTabs = useMemo<DetailTab[]>(
    () => (title?.kind === 'series' ? ['episodes', 'more', 'details'] : ['more', 'details']),
    [title?.kind],
  )

  const { gestures: tabSwipeGestures, suppressSwipe } = useTabSwipe({
    tabs: detailTabs,
    value: tab,
    onChange: (nextTab) => {
      triggerHaptic('selection')
      setTab(nextTab)
    },
    enabled: Boolean(title) && !selecting && !menuOpen && !watchMenu && !seasonMenu && !selectedPerson,
    animate: false,
  })

  const handleOverflowsChange = useCallback((next: boolean) => {
    setOverviewOverflows(next)
  }, [])

  const pageTint = ambient ? mixHex(ambient, colors.canvas, 0.80) : colors.canvas
  const hasPosterHero = Boolean(title?.posterPath)
  const heroFade = useMemo(
    () => canvasFade(pageTint, hasPosterHero ? 0.24 : 0.42, hasPosterHero ? 0.54 : 0.85),
    [pageTint, hasPosterHero],
  )
  const related = useMemo(() => {
    if (!title || tab !== 'more') return []
    const visible = (item: Title) => !isHidden(item.id) && isFamilyAllowed(item)
    const available = libraryTitles.filter(visible)
    const byKey = new Map(available.map((item) => [mediaKey(item), item]))
    return uniqueTitles([
      ...(onlineRelated ?? []).map((item) => byKey.get(mediaKey(item)) ?? item).filter(visible),
      ...relatedTitles(title, available),
    ]).slice(0, 12)
  }, [title, tab, onlineRelated, libraryTitles, isHidden, isFamilyAllowed])

  const isEpisodeWatched = (episodeId: string, seasonNumber: number, episodeNumber: number) => {
    const current = entry?.season === seasonNumber && entry?.episode === episodeNumber
    const progressValue = current && entry ? entry.position / entry.duration : 0
    const beforeCurrent = entry?.season === seasonNumber && entry.episode != null && episodeNumber < entry.episode
    return beforeCurrent || watched.includes(episodeId) || (current ? progressValue > 0.95 : false)
  }

  const episodes = useMemo(() => title && title.kind === 'series' ? episodesFor(title, season) : [], [title, season])

  const visibleEpisodes = useMemo(
    () => (episodeSort === 'newest' ? [...episodes].reverse() : episodes),
    [episodes, episodeSort],
  )
  const seasonWatched = episodes.length > 0 && episodes.every((episode) => isEpisodeWatched(episode.id, episode.season, episode.episode))
  const seasonOptions = title?.seasons ?? []
  const activeSeason = seasonOptions.find((entry) => entry.number === season) ?? seasonOptions[0]
  const openSeasonMenu = (kind: 'season' | 'sort' | 'actions', node: ViewRef | null) => {
    const anchor = anchorOf(node)
    if (anchor) setSeasonMenu({ kind, anchor })
  }
  const openWatchMenu = (node: ViewRef | null, align: 'start' | 'end' = 'start') => {
    if (!title) return
    if (!watchStatus) {
      triggerHaptic('light')
      setWatchStatus(title.id, 'watch-later')
      return
    }
    triggerHaptic('light')
    const anchor = anchorOf(node)
    if (anchor) setWatchMenu({ anchor, align })
  }
  const toggleSeasonWatched = () => {
    triggerHaptic('light')
    const ids = episodes.map((episode) => episode.id)
    setWatched((current) => seasonWatched
      ? current.filter((id) => !ids.includes(id))
      : [...new Set([...current, ...ids])])
    setSeasonMenu(null)
  }
  const collection = title ? customCollections.find((entry) => entry.titleIds.includes(title.id)) : undefined
  const watchStatus = title ? watchStatusFor(title.id) : null
  const cast = title?.castArtwork ?? []
  const blockedMessage = title
    ? !isFamilyAllowed(title)
      ? 'Kids & Family mode restricts this title. Change the mode in Settings → Kids & family.'
      : isHidden(title.id)
        ? 'This title is hidden. Restore it from Settings → Hidden titles.'
        : null
    : null
  const [titleSource] = useState(createTitleDataSource)
  const headerRenderRef = useRef<() => React.ReactNode>(() => null)
  const detailsRenderRef = useRef<() => React.ReactNode>(() => null)
  const episodeActionsRef = useRef({
    playEpisode: (_s: number, _e: number) => {},
    markEpisode: (_ep: { id: string; season: number; episode: number }) => {},
    toggleSelected: (_id: string) => {},
    startSelection: (_id?: string) => {},
    retrySeason: () => {},
    pushTitle: (_id: string) => {},
  })

  const headerVersion = title ? [
    title.id,
    title.name,
    title.backdropPath ?? '',
    title.posterPath,
    title.logoPath ?? '',
    title.overview,
    title.rating,
    title.year,
    title.certification,
    title.runtime,
    title.genres.join(','),
    pageTint,
    expanded ? '1' : '0',
    overviewOverflows ? '1' : '0',
    watchStatus ?? '',
    tab,
    season,
    episodes.length,
    activeSeason?.episodes ?? '',
    selecting ? '1' : '0',
    episodeSort,
    insets.top,
  ].join('|') : ''

  const detailsVersion = title ? [
    title.id,
    title.tagline ?? '',
    title.director,
    title.releaseDate ?? '',
    title.year,
    title.certification,
    title.genres.join(','),
    title.runtime,
    title.rating,
    title.country,
    title.seasons?.length ?? 0,
    cast.map((p) => `${p.name}:${p.character}:${p.profile ?? ''}`).join(','),
    collection?.id ?? '',
    collection?.name ?? '',
    collection?.titleIds.length ?? 0,
  ].join('|') : ''

  const allowStreaming = online && canPlayOnline(preferences) && Boolean(title?.tmdbId)
  const localPlaybackTitle = title?.source === 'online' && preferences.mode !== 'online'
    ? libraryTitles.find((item) => item.source === 'local' && mediaKey(item) === mediaKey(title))
    : title?.source !== 'online' ? title : undefined
  const fileAllowed = Boolean(localPlaybackTitle && (localPlaybackTitle.source !== 'server' || (online && preferences.mode !== 'local')))

  const listItems = useMemo<ListItem<TitleCellTypes>[]>(() => {
    if (!title) return []
    const rows: ListItem<TitleCellTypes>[] = [
      { key: 'header', type: 'header', data: { version: headerVersion, render: () => headerRenderRef.current() } },
    ]
    if (tab === 'episodes' && title.kind === 'series') {
      const seenEpisodes = new Set<string>()
      for (const episode of visibleEpisodes) {
        if (seenEpisodes.has(episode.id)) continue
        seenEpisodes.add(episode.id)
        const current = entry?.season === episode.season && entry?.episode === episode.episode
        const progressValue = current && entry && entry.duration > 0 ? entry.position / entry.duration : 0
        const isWatched = isEpisodeWatched(episode.id, episode.season, episode.episode)
        const isSelected = selectedEpisodes.includes(episode.id)
        rows.push({
          key: episode.id,
          type: 'episode',
          data: {
            episode,
            progressValue,
            isWatched,
            selecting,
            isSelected,
            onRowPress: selecting || (!blockedMessage && (allowStreaming || (fileAllowed && localPlaybackTitle &&
              titleHasFile(localPlaybackTitle, episode.season, episode.episode)))) ? () => {
              if (selecting) episodeActionsRef.current.toggleSelected(episode.id)
              else episodeActionsRef.current.playEpisode(episode.season, episode.episode)
            } : undefined,
            onRowLongPress: () => {
              if (!selecting) episodeActionsRef.current.startSelection(episode.id)
              else episodeActionsRef.current.toggleSelected(episode.id)
            },
            onActionPress: () => {
              if (selecting) episodeActionsRef.current.toggleSelected(episode.id)
              else episodeActionsRef.current.markEpisode(episode)
            },
          },
        })
      }
      if (visibleEpisodes.length === 0) {
        const status = title.source === 'online' && !title.onlineSeasonsLoaded?.includes(season)
          ? (seasonFailure === season ? 'retry' : 'loading')
          : title.source === 'server' && serverDetailsLoading ? 'loading' : 'empty'
        rows.push({
          key: `episodes-status-${season}`,
          type: 'episodesStatus',
          data: { status, season, onRetry: () => episodeActionsRef.current.retrySeason() },
        })
      }
    } else if (tab === 'more') {
      if (related.length) {
        for (let index = 0; index < related.length; index += 3) {
          const chunk = related.slice(index, index + 3)
          rows.push({
            key: `more-${chunk[0]!.id}`,
            type: 'moreRow',
            data: { items: chunk, onPress: (item) => episodeActionsRef.current.pushTitle(item.id) },
          })
        }
      } else {
        rows.push({
          key: 'more-status',
          type: 'moreStatus',
          data: { loading: online && wantsRecommendations && onlineRelated === null },
        })
      }
    } else if (tab === 'details') {
      rows.push({
        key: 'details',
        type: 'details',
        data: { version: detailsVersion, render: () => detailsRenderRef.current() },
      })
    }
    return rows
  }, [
    title,
    headerVersion,
    detailsVersion,
    tab,
    visibleEpisodes,
    entry,
    watched,
    selecting,
    selectedEpisodes,
    season,
    seasonFailure,
    serverDetailsLoading,
    related,
    onlineRelated,
    online,
    wantsRecommendations,
    allowStreaming,
    fileAllowed,
    localPlaybackTitle,
    blockedMessage,
  ])

  useEffect(() => {
    titleSource.replaceData(listItems)
  }, [listItems, titleSource])

  useEffect(() => () => titleSource.release(), [titleSource])

  const currentTitleId = title?.id
  const currentTmdbId = title?.tmdbId
  const personMatches = useMemo(() => {
    if (!selectedPerson || !currentTitleId) return []
    const needle = selectedPerson.name.toLowerCase()
    return libraryTitles.filter((item) =>
      item.id !== currentTitleId &&
      !isHidden(item.id) &&
      isFamilyAllowed(item) &&
      (item.cast.some((name) => name.toLowerCase() === needle) ||
        item.castArtwork?.some((member) => member.name.toLowerCase() === needle) ||
        item.director.toLowerCase().includes(needle)),
    )
  }, [selectedPerson, libraryTitles, currentTitleId, isHidden, isFamilyAllowed])

  const personCredits = useMemo(() => {
    if (!personDetails) return []
    const matchKeys = new Set(personMatches.map((item) => mediaKey(item)))
    const libraryByKey = new Map(
      libraryTitles.filter((item) => !isHidden(item.id) && isFamilyAllowed(item)).map((item) => [mediaKey(item), item]),
    )
    return personDetails.credits.filter((credit) => {
      if (currentTmdbId && credit.title.tmdbId === currentTmdbId && credit.title.kind === title?.kind) return false
      if (matchKeys.has(mediaKey(credit.title))) return false
      return true
    }).map((credit) => {
      const localMatch = libraryByKey.get(mediaKey(credit.title))
      return { ...credit, title: localMatch ?? credit.title, inLibrary: Boolean(localMatch) }
    })
  }, [personDetails, personMatches, libraryTitles, currentTmdbId, title?.kind, isHidden, isFamilyAllowed])

  if (!title) {
    if (titleLoading) return <TitleSkeleton onBack={() => navigation.goBack()} series={false} tint={pageTint} />
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16 }}>
          <CircleButton icon={chevronLeft} onPress={() => navigation.goBack()} size={48} iconSize={22} />
        </View>
        <EmptyState title="Title unavailable" />
      </View>
    )
  }

  const resumeSeason = entry?.season ?? season
  const resumeEpisode = entry?.episode ?? episodesFor(title, resumeSeason)[0]?.episode ?? 1
  const finished = entry ? entry.position / entry.duration >= 0.95 : false
  const started = entry ? entry.position > 0 && !finished : false
  const localAt = (seasonNumber: number, episodeNumber: number) =>
    fileAllowed && localPlaybackTitle && titleHasFile(localPlaybackTitle,
      title.kind === 'series' ? seasonNumber : undefined, title.kind === 'series' ? episodeNumber : undefined)
  const fallbackEpisode = !allowStreaming && localPlaybackTitle && fileAllowed && title.kind === 'series' &&
    !localAt(resumeSeason, resumeEpisode)
    ? Object.values(localPlaybackTitle.onlineEpisodes ?? {}).flat()
        .find((episode) => titleHasFile(localPlaybackTitle, episode.season, episode.episode))
    : undefined
  const playSeason = fallbackEpisode ? fallbackEpisode.season : resumeSeason
  const playEpisodeNumber = fallbackEpisode ? fallbackEpisode.episode : resumeEpisode
  const hasFile = Boolean(localAt(playSeason, playEpisodeNumber))
  const canPlay = hasFile || allowStreaming

  const playEpisode = (seasonNumber: number, episodeNumber: number) => {
    if (blockedMessage) return
    if (localPlaybackTitle && localAt(seasonNumber, episodeNumber)) {
      navigation.push('Player', { id: localPlaybackTitle.id, season: seasonNumber, episode: episodeNumber })
    } else if (allowStreaming && nativeLibrary().isOnline()) {
      navigation.push('RemotePlayer', {
        id: onlineId(title.kind === 'series' ? 'tv' : 'movie', title.tmdbId),
        progressId: title.id,
        season: seasonNumber,
        episode: episodeNumber,
      })
    }
  }

  const playLabel = !canPlay
    ? (canPlayOnline(preferences) && Boolean(title.tmdbId) ? 'Play online' : 'Unavailable')
    : `${!hasFile ? 'Play online' : finished ? 'Watch again' : started ? 'Continue watching' : 'Start watching'}${title.kind === 'series' ? ` S${playSeason}E${playEpisodeNumber}` : ''}`

  const facts = [
    title.year ? String(title.year) : '',
    title.certification,
    title.kind === 'series'
      ? (title.seasons?.length ? `${title.seasons.length} ${title.seasons.length === 1 ? 'Season' : 'Seasons'}` : '')
      : (title.runtime ? minutesLabel(title.runtime) : ''),
  ].filter(Boolean)
  const genres = title.genres.slice(0, 3)
  const artUrl = title.posterPath
    ? posterUrl(title.posterPath)
    : title.backdropPath ? backdropUrl(title.backdropPath) : undefined
  const logo = title.logoPath
  const trailer = title.trailer
  const openTrailer = () => {
    setMenuOpen(false)
    const url = trailer
      ? `https://www.youtube.com/watch?v=${trailer}`
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title.name} ${title.year} trailer`)}`
    void Linking.openURL(url).catch(() => {})
  }
  const markEpisode = (episode: { id: string; season: number; episode: number }) => {
    const isWatched = watched.includes(episode.id)
    if (isWatched) {
      setWatched((current) => current.filter((id) => id !== episode.id))
      return
    }
    setWatched((current) => [...current, episode.id])
    setProgress(title.id, {
      position: title.runtime * 60,
      duration: title.runtime * 60,
      season: episode.season,
      episode: episode.episode,
    })
  }
  const toggleSelected = (id: string) => {
    setSelectedEpisodes((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])
  }
  const startSelection = (id?: string) => {
    setSelecting(true)
    setSelectedEpisodes(id ? [id] : [])
  }
  const allVisibleSelected = visibleEpisodes.length > 0 && visibleEpisodes.every((episode) => selectedEpisodes.includes(episode.id))
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedEpisodes((current) => current.filter((id) => !visibleEpisodes.some((episode) => episode.id === id)))
    } else {
      setSelectedEpisodes((current) => [...new Set([...current, ...visibleEpisodes.map((episode) => episode.id)])])
    }
  }
  const finishSelected = () => {
    if (!selectedEpisodes.length) return
    triggerHaptic('success')
    setWatched((current) => [...new Set([...current, ...selectedEpisodes])])
    const last = visibleEpisodes.filter((episode) => selectedEpisodes.includes(episode.id)).at(-1)
    if (last) {
      const duration = Math.max(last.runtime, title.runtime, 1) * 60
      setProgress(title.id, {
        position: duration,
        duration,
        season: last.season,
        episode: last.episode,
      })
    }
    setSelecting(false)
    setSelectedEpisodes([])
  }
  episodeActionsRef.current = {
    playEpisode,
    markEpisode,
    toggleSelected,
    startSelection,
    retrySeason: () => {
      setSeasonFailure(null)
      setSeasonRetry((value) => value + 1)
    },
    pushTitle: (id: string) => navigation.push('Title', { id }),
  }

  headerRenderRef.current = () => (
    <View layout={{ paddingBottom: 16 }}>
      <View layout={{ height: 440 + insets.top, overflow: 'hidden' }} style={{ background: pageTint }}>
        {artUrl ? (
          hasPosterHero ? (
            <View layout={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }}>
              <ArtworkImage url={artUrl} resizeMode="cover" />
              <View layout={fill} style={{ background: gradient(heroFade) }} />
            </View>
          ) : (
            <>
              <ArtworkImage url={artUrl} resizeMode="cover" />
              <View layout={fill} style={{ background: gradient(heroFade) }} />
            </>
          )
        ) : null}
        <View
          layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 90 }}
          style={{ background: gradient([rgba(pageTint, 0.86), rgba(pageTint, 0)]) }}
        />
        <View layout={{ position: 'absolute', bottom: 28, left: 20, right: 20, alignItems: 'center' }}>
          <TitleLogo path={logo} name={title.name} width="78%" height={92} fontSize={34} lineHeight={40} />
        </View>
      </View>

      <View layout={{ paddingHorizontal: 20, gap: 18, paddingTop: 16 }}>
        <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {title.source === 'online' ? <FactChip icon={globeIcon} /> : null}
            {facts.map((fact) => (
              <FactChip key={fact} label={fact} />
            ))}
            {title.rating > 0 ? <FactChip icon={starIcon} label={title.rating.toFixed(1)} /> : null}
          </View>
          {genres.length ? (
            <View
              layout={{ minHeight: 28, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, borderWidth: 0.75 }}
              style={{ background: glass.pill, borderColor: glass.borderSoft, cornerRadius: 999 }}
            >
              {genres.map((genre, index) => (
                <View key={genre} layout={{ flexDirection: 'row', alignItems: 'center' }}>
                  {index > 0 ? (
                    <View layout={{ width: 1, height: 12, marginHorizontal: 10 }} style={{ background: alphaColor(colors.ink, 0.28) }} />
                  ) : null}
                  <Text weight="medium" fontSize={12} color={colors.ink}>{genre}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <View layout={{ alignItems: 'center' }}>
          <View ref={watchTrigger}>
            <WatchlistPill status={watchStatus} onPress={() => openWatchMenu(watchTrigger.current)} />
          </View>
        </View>

        <OverviewBlock
          overview={title.overview}
          expanded={expanded}
          overflows={overviewOverflows}
          onOverflowsChange={handleOverflowsChange}
          onToggle={() => setExpanded((value) => !value)}
        />

        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {title.kind === 'series' ? (
            <TabButton label="Episodes" active={tab === 'episodes'} onPress={() => setTab('episodes')} />
          ) : null}
          <TabButton label="More Like This" active={tab === 'more'} onPress={() => setTab('more')} />
          <TabButton label="Details" active={tab === 'details'} onPress={() => setTab('details')} />
        </View>

        {tab === 'episodes' && title.kind === 'series' ? (
          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View ref={seasonTrigger} layout={{ flex: 1, flexShrink: 1 }}>
              <Pressable
                onPress={() => openSeasonMenu('season', seasonTrigger.current)}
                haptic="light"
                layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' }}
              >
                <Text weight="bold" fontSize={17} color={colors.ink} numberOfLines={1}>{`Season ${season}`}</Text>
                <Text weight="medium" fontSize={15} color={colors.muted}>{`(${activeSeason?.episodes ?? episodes.length})`}</Text>
                <Icon source={chevronDownIcon} size={20} color={colors.ink} />
              </Pressable>
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View ref={sortTrigger}>
                <CircleButton
                  icon={arrowUpDownIcon}
                  onPress={() => openSeasonMenu('sort', sortTrigger.current)}
                  size={46}
                  iconSize={19}
                  background={glass.pill}
                  color={colors.ink}
                  border={glass.border}
                />
              </View>
              <View ref={actionsTrigger}>
                <CircleButton
                  icon={moreIcon}
                  onPress={() => openSeasonMenu('actions', actionsTrigger.current)}
                  size={46}
                  iconSize={20}
                  background={glass.pill}
                  color={colors.ink}
                  border={glass.border}
                />
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  )

  const castList = cast.length
    ? cast
    : title.cast.map((name) => ({ name, character: '', profile: null }))

  const releaseLabel = formatReleaseDate(title.releaseDate, title.year)

  const detailRows: Array<{ label: string; value: string; rating?: number }> = [
    title.director
      ? { label: title.kind === 'series' ? 'Creator' : 'Director', value: title.director }
      : null,
    releaseLabel
      ? { label: title.kind === 'series' ? 'First Aired' : 'Released', value: releaseLabel }
      : null,
    title.certification
      ? { label: 'Age Rating', value: title.certification }
      : null,
    title.runtime > 0
      ? {
          label: 'Runtime',
          value: title.kind === 'series' ? `${title.runtime} min / ep` : minutesLabel(title.runtime),
        }
      : null,
    title.kind === 'series' && title.seasons?.length
      ? {
          label: 'Seasons',
          value: `${title.seasons.length} (${totalEpisodes(title)} episodes)`,
        }
      : null,
    title.genres.length > 0
      ? { label: 'Genres', value: title.genres.join(', ') }
      : null,
    title.rating > 0
      ? {
          label: 'Rating',
          value: `${(title.rating / 2).toFixed(1)} / 5`,
          rating: title.rating,
        }
      : null,
    title.country
      ? { label: 'Country', value: title.country }
      : null,
  ].filter((row): row is { label: string; value: string; rating?: number } => Boolean(row))

  detailsRenderRef.current = () => (
    <View layout={{ gap: 22, paddingTop: 4 }}>
      {title.tagline ? (
        <View layout={{ paddingHorizontal: 20 }}>
          <Text weight="medium" fontSize={15} lineHeight={22} color={alphaColor(colors.ink, 0.72)}>
            {`“${title.tagline}”`}
          </Text>
        </View>
      ) : null}

      {detailRows.length > 0 ? (
        <View layout={{ paddingHorizontal: 20 }}>
          <View
            layout={{ overflow: 'hidden', borderWidth: 0.75 }}
            style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 18 }}
          >
            {detailRows.map((row, index) => (
              <View
                key={row.label}
                layout={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 12,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                }}
              >
                {index > 0 ? (
                  <View
                    layout={{ position: 'absolute', top: 0, left: 16, right: 16, height: 0.5 }}
                    style={{ background: alphaColor(colors.ink, 0.12) }}
                  />
                ) : null}
                <Text weight="medium" fontSize={13} color={colors.muted} layout={{ width: 86, paddingTop: 2 }}>
                  {row.label}
                </Text>
                <View layout={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  {row.rating != null ? <StarRating rating={row.rating} /> : null}
                  <Text weight="bold" fontSize={14.5} lineHeight={20} color={colors.ink} layout={{ flexShrink: 1 }}>
                    {row.value}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {castList.length > 0 ? (
        <CastRow
          people={castList}
          onSelect={(person) => setSelectedPerson(person)}
          onHorizontalScroll={suppressSwipe}
        />
      ) : null}

      {collection ? (
        <View layout={{ paddingHorizontal: 20 }}>
          <Pressable
            onPress={() => navigation.push('CustomCollection', { id: collection.id })}
            haptic="light"
            pressScale={0.98}
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 0.75 }}
            style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 18 }}
          >
            <View
              layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: alphaColor(colors.ink, 0.10), cornerRadius: 12 }}
            >
              <Icon source={collectionsIcon} size={19} color={colors.ink} />
            </View>
            <View layout={{ flex: 1, gap: 2 }}>
              <Text weight="bold" fontSize={14} color={colors.ink}>{collection.name}</Text>
              <Text weight="regular" fontSize={12} color={colors.muted}>{`${collection.titleIds.length} titles in this collection`}</Text>
            </View>
            <Icon source={chevronRight} size={18} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
    </View>
  )

  return (
    <View layout={{ flex: 1 }} style={{ background: pageTint }}>
      <View layout={{ flex: 1 }} gestureRecognizers={tabSwipeGestures}>
        <List
          layout={{ flex: 1 }}
          estimatedItemSize={120}
          dataSource={titleSource}
          renderers={titleRenderers}
          contentPadding={{ bottom: 116 }}
          showsVerticalScrollIndicator={false}
        />
      </View>
      <TopFade color={pageTint} />

      <View
        layout={{ position: 'absolute', top: insets.top + 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' }}
      >
        <CircleButton
          icon={chevronLeft}
          onPress={() => navigation.goBack()}
          size={48}
          iconSize={22}
          background={glass.hud}
          color={colors.ink}
          border={glass.border}
        />
        <View ref={moreTrigger}>
          <CircleButton
            icon={moreIcon}
            onPress={() => setMenuOpen((value) => !value)}
            size={48}
            iconSize={20}
            background={glass.hud}
            color={colors.ink}
            border={glass.border}
          />
        </View>
      </View>

      {seasonMenu?.kind === 'season' ? (
        <FloatingMenu anchor={seasonMenu.anchor} width={244} onClose={() => setSeasonMenu(null)}>
          {seasonOptions.map((seasonInfo) => (
            <FloatingMenuItem
              key={seasonInfo.number}
              label={`Season ${seasonInfo.number} (${seasonInfo.episodes})`}
              selected={seasonInfo.number === season}
              onPress={() => {
                setSeason(seasonInfo.number)
                setSelectedEpisodes([])
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'sort' ? (
        <FloatingMenu anchor={seasonMenu.anchor} align="end" width={184} onClose={() => setSeasonMenu(null)}>
          {(['oldest', 'newest'] as const).map((order) => (
            <FloatingMenuItem
              key={order}
              label={order === 'oldest' ? 'Oldest first' : 'Newest first'}
              selected={episodeSort === order}
              onPress={() => {
                setEpisodeSort(order)
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'actions' ? (
        <FloatingMenu anchor={seasonMenu.anchor} align="end" width={244} onClose={() => setSeasonMenu(null)}>
          <FloatingMenuItem
            label={seasonWatched ? 'Mark as unwatched' : 'Mark as watched'}
            icon={seasonWatched ? eyeOffIcon : eyeIcon}
            onPress={toggleSeasonWatched}
          />
        </FloatingMenu>
      ) : null}

      {menuOpen ? (
        <View layout={fill}>
          <Pressable onPress={() => setMenuOpen(false)} layout={fill} pressScale={1} pressOpacity={1} />
          <View
            layout={{ position: 'absolute', top: insets.top + 56, right: 16, width: 228, paddingVertical: 6, borderWidth: 0.75 }}
            style={{ background: glass.menu, borderColor: glass.border, cornerRadius: 18, boxShadow: glass.menuShadow }}
          >
            <MenuRow
              icon={watchStatus ? watchStatusOption(watchStatus).icon : bookmarkIcon}
              label={watchStatus ? `Watchlist: ${watchStatusOption(watchStatus).label}` : 'Add to Watchlist'}
              onPress={() => {
                setMenuOpen(false)
                openWatchMenu(moreTrigger.current, 'end')
              }}
            />
            {title.source === 'local' ? (
              <MenuRow
                icon={searchIcon}
                label={title.tmdbId ? 'Edit title match' : 'Identify / edit'}
                onPress={() => {
                  setMenuOpen(false)
                  navigation.push('IdentifyTitle', { id: title.id })
                }}
              />
            ) : null}
            {!collectionsSynced || title.tmdbId ? <MenuRow
              icon={collectionsIcon}
              label="Add to collection"
              onPress={() => {
                setMenuOpen(false)
                if (customCollections.length) {
                  navigation.navigate('CustomCollection', { add: title.id })
                } else {
                  navigation.navigate('CustomCollection', { create: true, add: title.id })
                }
              }}
            /> : null}
            <MenuRow
              icon={isHidden(title.id) ? eyeIcon : eyeOffIcon}
              label={isHidden(title.id) ? 'Restore' : 'Remove this title'}
              onPress={() => {
                const hiding = !isHidden(title.id)
                toggleHidden(title.id)
                setMenuOpen(false)
                if (hiding) navigation.goBack()
              }}
            />
          </View>
        </View>
      ) : null}

      {watchMenu && watchStatus ? (
        <FloatingMenu
          anchor={watchMenu.anchor}
          align={watchMenu.align}
          width={244}
          onClose={() => setWatchMenu(null)}
        >
          {watchStatusOptions
            .filter((option) => !option.seriesOnly || title.kind === 'series')
            .map((option) => (
              <FloatingMenuItem
                key={option.value}
                label={option.label}
                icon={option.icon}
                selected={watchStatus === option.value}
                onPress={() => {
                  setWatchStatus(title.id, option.value)
                  setWatchMenu(null)
                }}
              />
            ))}
          <FloatingMenuItem
            label="Remove from Watchlist"
            icon={trashIcon}
            onPress={() => {
              removeWatchlist(title.id)
              setWatchMenu(null)
            }}
          />
        </FloatingMenu>
      ) : null}

      {selecting ? (
        <View
          layout={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(insets.bottom, 12),
            padding: 12,
            gap: 10,
            borderWidth: 0.75,
          }}
          style={{ background: alphaColor(pageTint, 0.82), borderColor: glass.border, cornerRadius: 28, boxShadow: glass.dockShadow }}
        >
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <CircleButton icon={closeIcon} onPress={() => { setSelecting(false); setSelectedEpisodes([]) }} size={44} iconSize={18} />
            <Text weight="bold" fontSize={15} color={colors.ink} textAlign="center" layout={{ flex: 1 }}>
              {selectedEpisodes.length ? `${selectedEpisodes.length} selected` : 'Select episodes'}
            </Text>
            <Pressable
              onPress={toggleSelectAll}
              haptic="selection"
              layout={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderWidth: 0.75 }}
              style={{ background: glass.pill, borderColor: glass.border, cornerRadius: 999 }}
            >
              <Text weight="bold" fontSize={12} color={colors.ink}>{allVisibleSelected ? 'Clear' : 'Select all'}</Text>
            </Pressable>
          </View>
          <View layout={{ flexDirection: 'row', gap: 10 }}>
            <View layout={{ flex: 1 }}>
              <PrimaryButton label="Mark as finished" onPress={finishSelected} disabled={!selectedEpisodes.length} haptic="success" />
            </View>
          </View>
        </View>
      ) : blockedMessage ? (
        <View
          layout={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(insets.bottom, 12),
            padding: 8,
            borderWidth: 0.75,
          }}
          style={{ background: alphaColor(pageTint, 0.82), borderColor: glass.border, cornerRadius: 24, boxShadow: glass.dockShadow }}
        >
          <View
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 }}
            style={{ background: glass.surface, cornerRadius: 16 }}
          >
            <Icon source={eyeOffIcon} size={20} color={colors.muted} />
            <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted} layout={{ flex: 1 }}>
              {blockedMessage}
            </Text>
          </View>
        </View>
      ) : (
      <View
        layout={{
          position: 'absolute',
          left: 16,
          right: 16,
          bottom: Math.max(insets.bottom, 12),
          padding: 8,
          flexDirection: 'row',
          gap: 10,
          borderWidth: 0.75,
        }}
        style={{ background: alphaColor(pageTint, 0.78), borderColor: glass.border, cornerRadius: 999, boxShadow: glass.dockShadow }}
      >
        <View layout={{ flex: 1 }}>
          <PrimaryButton
            label={playLabel}
            onPress={() => playEpisode(playSeason, playEpisodeNumber)}
            icon={playIcon}
            disabled={!canPlay}
          />
        </View>
        {trailer ? <CircleButton
          icon={filmIcon}
          onPress={openTrailer}
          size={52}
          iconSize={21}
          background={glass.pill}
          color={colors.ink}
          border={glass.border}
        /> : null}
      </View>
      )}
      <BottomSheet
        open={Boolean(selectedPerson)}
        title={personDetails?.name ?? selectedPerson?.name ?? ''}
        scrollable
        onClose={() => setSelectedPerson(null)}
      >
        {selectedPerson ? (
          <PersonDetailSheet
            person={selectedPerson}
            details={personDetails}
            loading={personLoading}
            bioExpanded={personBioExpanded}
            onToggleBio={() => setPersonBioExpanded((value) => !value)}
            matches={personMatches}
            credits={personCredits}
            online={online}
            canOpenOnline={preferences.mode !== 'local'}
            onOpenTitle={(item) => {
              setSelectedPerson(null)
              if (item.source === 'online' && !getTitle(item.id)) registerOnlineTitle(item)
              navigation.push('Title', { id: item.id })
            }}
          />
        ) : null}
      </BottomSheet>
    </View>
  )
}

function formatPersonDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  const year = Number(match[1])
  const month = RELEASE_MONTHS[Number(match[2]) - 1]
  const day = Number(match[3])
  return month && day > 0 ? `${month} ${day}, ${year}` : value
}

function PersonDetailSheet({
  person,
  details,
  loading,
  bioExpanded,
  onToggleBio,
  matches,
  credits,
  online,
  canOpenOnline,
  onOpenTitle,
}: {
  person: CastMember
  details: PersonDetails | null
  loading: boolean
  bioExpanded: boolean
  onToggleBio: () => void
  matches: Title[]
  credits: Array<{ title: Title; role: string; popularity: number; inLibrary: boolean }>
  online: boolean
  canOpenOnline: boolean
  onOpenTitle: (item: Title) => void
}) {
  const colors = useColors()
  const profile = details?.profilePath ?? person.profile
  const initials = person.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)
  const bio = details?.biography ?? ''
  const longBio = bio.length > 220
  const metaLines = [
    person.character ? `As ${person.character}` : '',
    details?.knownFor ? details.knownFor : '',
    details?.birthday
      ? `Born ${formatPersonDate(details.birthday)}${details.placeOfBirth ? ` · ${details.placeOfBirth}` : ''}`
      : details?.placeOfBirth ?? '',
  ].filter(Boolean)

  return (
    <View layout={{ paddingHorizontal: 8, gap: 16 }}>
      <View layout={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <View
          layout={{ width: 72, height: 104, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
          style={{ background: colors.surface, cornerRadius: 12 }}
        >
          {profile ? (
            <ArtworkImage
              url={posterUrl(profile, 'w185')}
              recyclingKey={`person:${details?.id ?? person.name}:${profile}`}
              fallback={<Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>}
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>
          )}
        </View>
        <View layout={{ flex: 1, gap: 4 }}>
          {metaLines.map((line, index) => (
            <Text
              key={`${index}-${line}`}
              weight={index === 0 && person.character ? 'bold' : 'regular'}
              fontSize={index === 0 ? 14 : 12.5}
              lineHeight={18}
              color={index === 0 ? colors.ink : colors.muted}
            >
              {line}
            </Text>
          ))}
          {!metaLines.length && !loading ? (
            <Text weight="regular" fontSize={13} color={colors.muted}>Cast & crew details</Text>
          ) : null}
        </View>
      </View>

      {loading && !details ? (
        <View layout={{ gap: 8 }}>
          <SkeletonBlock width="100%" height={13} radius={4} />
          <SkeletonBlock width="92%" height={13} radius={4} />
          <SkeletonBlock width="68%" height={13} radius={4} />
        </View>
      ) : bio ? (
        <View layout={{ gap: 4 }}>
          <Text weight="regular" fontSize={13} lineHeight={20} numberOfLines={bioExpanded ? 0 : 4} color={alphaColor(colors.ink, 0.84)}>
            {bio}
          </Text>
          {longBio ? (
            <Pressable onPress={onToggleBio} haptic="selection" layout={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
              <Text weight="bold" fontSize={12.5} color={colors.brand}>{bioExpanded ? 'Less' : 'Read more'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : !online && !matches.length ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          Connect to the internet to load biography and full filmography from TMDB.
        </Text>
      ) : null}

      {matches.length > 0 ? (
        <View layout={{ gap: 6 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>In your library</Text>
          {matches.slice(0, 8).map((item) => (
            <Pressable
              key={item.id}
              onPress={() => onOpenTitle(item)}
              haptic="light"
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 60 }}
              style={{ cornerRadius: 12 }}
            >
              <Poster title={item} width={40} aspectRatio={2 / 3} radius={6} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{item.name}</Text>
                <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
                  {[item.year ? String(item.year) : '', item.kind === 'series' ? 'TV Show' : 'Movie'].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Icon source={chevronRight} size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {credits.length > 0 ? (
        <View layout={{ gap: 6 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>
            {canOpenOnline ? 'Known for' : 'Known credits (not in local library)'}
          </Text>
          {credits.slice(0, 14).map((credit) => {
            const interactive = canOpenOnline || credit.inLibrary
            const subtitle = [
              credit.title.year ? String(credit.title.year) : '',
              credit.title.kind === 'series' ? 'TV Show' : 'Movie',
              credit.role ? credit.role : '',
            ].filter(Boolean).join(' · ')
            return (
              <Pressable
                key={credit.title.id}
                onPress={interactive ? () => onOpenTitle(credit.title) : undefined}
                disabled={!interactive}
                haptic="light"
                layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 60 }}
                style={{ cornerRadius: 12, opacity: interactive ? 1 : 0.78 }}
              >
                <Poster title={credit.title} width={40} aspectRatio={2 / 3} radius={6} online={credit.title.source === 'online' && canOpenOnline} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{credit.title.name}</Text>
                  <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>{subtitle}</Text>
                </View>
                {interactive ? <Icon source={chevronRight} size={18} color={colors.muted} /> : null}
              </Pressable>
            )
          })}
        </View>
      ) : !loading && matches.length === 0 && !bio ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          No additional filmography details found for this person.
        </Text>
      ) : null}
    </View>
  )
}

function FactChip({ label, icon }: { label?: string; icon?: Parameters<typeof Icon>[0]['source'] }) {
  const colors = useColors()
  return (
    <View
      layout={{ minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, borderWidth: 0.75 }}
      style={{ background: glass.pill, borderColor: glass.borderSoft, cornerRadius: 999 }}
    >
      {icon ? <Icon source={icon} size={13} color={colors.ink} /> : null}
      {label ? <Text weight="medium" fontSize={12} color={colors.ink}>{label}</Text> : null}
    </View>
  )
}

function WatchlistPill({ status, onPress }: { status: WatchStatus | null; onPress: () => void }) {
  const colors = useColors()
  const option = status ? watchStatusOption(status) : null
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      layout={{
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        paddingHorizontal: 22,
        borderWidth: 0.75,
      }}
      style={{
        background: glass.pill,
        borderColor: glass.border,
        cornerRadius: 999,
      }}
    >
      <Icon source={option?.icon ?? bookmarkIcon} size={18} color={colors.ink} />
      <Text weight="bold" fontSize={15} color={colors.ink}>{option?.label ?? 'Add to Watchlist'}</Text>
    </Pressable>
  )
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={active ? undefined : 'selection'}
      pressScale={0.95}
      layout={{ minHeight: 46, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, borderWidth: 0.75 }}
      style={{
        background: active ? colors.brand : glass.pill,
        borderColor: active ? colors.brand : glass.borderSoft,
        cornerRadius: 999,
      }}
    >
      <Text weight={active ? 'bold' : 'medium'} fontSize={14} color={active ? colors.onBrand : colors.ink} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}

const STAR_SIZE = 18

function StarRating({ rating }: { rating: number }) {
  const colors = useColors()
  const score = Math.max(0, Math.min(5, rating / 2))
  const totalWidth = STAR_SIZE * 5
  return (
    <View layout={{ width: totalWidth, height: STAR_SIZE, overflow: 'hidden' }}>
      <View layout={{ flexDirection: 'row' }}>
        {[0, 1, 2, 3, 4].map((index) => (
          <Icon key={index} source={starIcon} size={STAR_SIZE} color={alphaColor(colors.ink, 0.22)} />
        ))}
      </View>
      <View layout={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: (score / 5) * totalWidth, overflow: 'hidden' }}>
        <View layout={{ width: totalWidth, flexDirection: 'row' }}>
          {[0, 1, 2, 3, 4].map((index) => (
            <Icon key={index} source={starIcon} size={STAR_SIZE} color={colors.ink} />
          ))}
        </View>
      </View>
    </View>
  )
}

type CastMember = { id?: number; name: string; character: string; profile: string | null }
type CastCellTypes = {
  person: { member: CastMember; onPress: () => void }
}

const castRenderers: ListRenderers<CastCellTypes> = {
  person: ({ item }) => <CastCard member={item.data.member} onPress={item.data.onPress} />,
}

function createCastDataSource() {
  return createListDataSource<CastCellTypes>({
    isContentEqualByType: {
      person: (a, b) =>
        a.data.member.name === b.data.member.name &&
        a.data.member.character === b.data.member.character &&
        a.data.member.profile === b.data.member.profile,
    },
  })
}

function CastCard({ member, onPress }: { member: CastMember; onPress: () => void }) {
  const colors = useColors()
  const initials = member.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)

  return (
    <View layout={{ paddingRight: 12 }}>
      <Pressable onPress={onPress} pressScale={0.96} layout={{ width: 100, gap: 6 }}>
        <View
          layout={{
            width: 100,
            height: 150,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 0.5,
          }}
          style={{
            background: alphaColor(colors.ink, 0.14),
            borderColor: alphaColor(colors.ink, 0.18),
            cornerRadius: 12,
          }}
        >
          {member.profile ? (
            <ArtworkImage
              url={posterUrl(member.profile, 'w185')}
              recyclingKey={`cast:${member.name}:${member.profile}`}
              fallback={(
                <Text weight="black" fontSize={22} color={colors.muted}>
                  {initials || '?'}
                </Text>
              )}
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>
              {initials || '?'}
            </Text>
          )}
        </View>
        <View layout={{ gap: 2 }}>
          <Text weight="bold" fontSize={12.5} lineHeight={16} numberOfLines={2} color={colors.ink}>
            {member.name}
          </Text>
          {member.character ? (
            <Text weight="regular" fontSize={11} lineHeight={14} numberOfLines={1} color={colors.muted}>
              {member.character}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  )
}

function CastRow({
  people,
  onSelect,
  onHorizontalScroll,
}: {
  people: CastMember[]
  onSelect: (person: CastMember) => void
  onHorizontalScroll: () => void
}) {
  const colors = useColors()
  const [source] = useState(createCastDataSource)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onHorizontalScrollRef = useRef(onHorizontalScroll)
  onHorizontalScrollRef.current = onHorizontalScroll

  const guardGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = () => {
      onHorizontalScrollRef.current()
      return false
    }
    return [pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of guardGestures) gesture.dispose()
  }, [guardGestures])

  const items = useMemo<ListItem<CastCellTypes>[]>(
    () =>
      people.slice(0, 16).map((member, index) => ({
        key: `${member.name}-${index}`,
        type: 'person',
        data: {
          member,
          onPress: () => onSelectRef.current(member),
        },
      })),
    [people],
  )

  useEffect(() => {
    source.replaceData(items)
  }, [items, source])

  useEffect(() => () => source.release(), [source])

  return (
    <View layout={{ gap: 12 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 }}>
        <Text weight="bold" fontSize={18} color={colors.ink}>Cast & Crew</Text>
        <Text weight="medium" fontSize={12} color={colors.muted}>{`${people.length}`}</Text>
      </View>
      <View gestureRecognizers={guardGestures}>
        <List
          horizontal
          layout={{ height: 214, flex: 0 }}
          estimatedItemSize={112}
          dataSource={source}
          renderers={castRenderers}
          contentPadding={{ left: 20, right: 20 }}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </View>
  )
}

const RELEASE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function formatReleaseDate(releaseDate?: string, year?: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(releaseDate ?? '')
  if (match) {
    const parsedYear = Number(match[1])
    const month = RELEASE_MONTHS[Number(match[2]) - 1]
    const day = Number(match[3])
    if (month && day > 0) return `${month} ${day}, ${parsedYear}`
  }
  return year && year > 0 ? String(year) : ''
}

function OverviewBlock({
  overview,
  expanded,
  overflows,
  onOverflowsChange,
  onToggle,
}: {
  overview: string
  expanded: boolean
  overflows: boolean
  onOverflowsChange: (next: boolean) => void
  onToggle: () => void
}) {
  const colors = useColors()
  const clampedRef = useRef<ViewRef>(null)
  const fullRef = useRef<ViewRef>(null)

  useLayoutEffect(() => {
    if (!overview) {
      if (overflows) onOverflowsChange(false)
      return
    }
    let live = true
    let raf: number | null = null
    const measure = (attempt: number) => {
      if (!live) return
      const clamped = clampedRef.current?.getFrame()
      const full = fullRef.current?.getFrame()
      if (clamped && full && clamped.width > 0 && clamped.height > 0 && full.height > 0) {
        if (!expanded) {
          const next = full.height > clamped.height + 1
          if (next !== overflows) onOverflowsChange(next)
        }
        return
      }
      if (attempt < 8) raf = requestAnimationFrame(() => measure(attempt + 1))
    }
    measure(0)
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [overview, expanded, overflows, onOverflowsChange])

  return (
    <View layout={{ gap: 8 }}>
      <View>
        <View ref={clampedRef}>
          <Text
            weight="regular"
            fontSize={14}
            lineHeight={22}
            textAlign="center"
            numberOfLines={expanded ? 0 : 4}
            color={alphaColor(colors.ink, 0.8)}
          >
            {overview || 'No synopsis is available.'}
          </Text>
        </View>
        {overview ? (
          <View
            ref={fullRef}
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', top: 0, left: 0, right: 0 }}
            style={{ opacity: 0 }}
          >
            <Text
              weight="regular"
              fontSize={14}
              lineHeight={22}
              textAlign="center"
              numberOfLines={0}
              color={alphaColor(colors.ink, 0.8)}
            >
              {overview}
            </Text>
          </View>
        ) : null}
      </View>
      {overflows ? (
        <Pressable onPress={onToggle} layout={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <Text weight="bold" fontSize={13} color={colors.brand}>{expanded ? 'Less Details' : 'More Details'}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function MenuRow({
  label,
  icon,
  onPress,
}: {
  label: string
  icon: Parameters<typeof Icon>[0]['source']
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 }}
    >
      <Icon source={icon} size={17} color={colors.ink} />
      <Text weight="medium" fontSize={14} color={colors.ink}>{label}</Text>
    </Pressable>
  )
}
