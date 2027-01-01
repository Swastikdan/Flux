import { desktop, pageGutter } from '@/desktop'
import { useDesktopHeader } from '@/desktop-header'
import { DeviceVideoRow } from '@/components/DeviceVideoRow'
import { useSmartDownloads } from '@/smart-downloads'
import { Fragment } from 'react'
import { useLabs, homeSections } from '@/labs'
import { ReleaseRows } from '@/components/ReleaseRows'
import { useHeroLayout } from '@/responsive'
import { useQuery } from '@tanstack/react-query'
import {
  ScrollView,
  ScrollViewContent,
  TextInput,
  View,
  useSafeAreaInsets,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { directPlayerParams, parseDirectVideoUrl } from '@/direct-video'
import { usePlayTitle } from '@/play-title'
import {
  episodeName,
  getTitle,
  nextLibraryEpisode,
  mediaKey,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { fetchOnlineHome, fetchOnlineTrending } from '@/online'
import { queryKeys } from '@/query'
import { watchMoodOption } from '@/watchlist'
import { warmTitleArt } from '@/components/MediaCard'
import {
  artworkColor,
  artworkPalette,
  heroArtwork,
  LOGO_SIZE,
  cachedArtworkColor,
  isArtworkCached,
  posterUrl,
  warmArtwork,
  type ArtworkPalette,
} from '@/remote-image'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { useOpenSettings } from '@/settings-nav'
import { useApp, usePlaybackProgress } from '@/state'
import { tabBarHeight, useDockScroll, useTabSwitcher } from '@/tab-context'
import searchIcon from '@/assets/icons/search.svg'
import filmIcon from '@/assets/icons/film.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { HomeSkeleton } from '@/components/Skeleton'
import { HeroCarousel } from '@/components/HeroCarousel'
import { Button, PrimaryButton } from '@/components/Buttons'
import { SetupCards } from '@/components/SetupCards'
import { PullToRefresh } from '@/components/PullToRefresh'
import { Text } from '@/components/Text'
import { TopFade } from '@/components/TopFade'
import { artworkFadeToCanvas, gradient, rgba, useColors } from '@/theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type Stack = StackNavigationProp<RootStackParamList>

export function HomeScreen() {
  const labs = useLabs()
  const { enabled } = labs
  const homeOrder = homeSections(labs)
  const navigation = useNavigation<Stack>()
  const openSettings = useOpenSettings()
  const { wide, heroHeight } = useHeroLayout()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { activeTab, showTab } = useTabSwitcher()
  const [focused, setFocused] = useState(() => navigation.isFocused())
  useEffect(() => {
    const focus = navigation.addListener('focus', () => setFocused(true))
    const blur = navigation.addListener('blur', () => setFocused(false))
    return () => {
      focus()
      blur()
    }
  }, [navigation])
  const [scrolledDown, setScrolledDown] = useState(false)
  const onDockScroll = useDockScroll('home')
  const active = activeTab === 'home' && focused
  useSmartDownloads(active && !!enabled.downloads)
  const {
    preferences,
    online,
    syncPebbly,
    pebbly,
    isHidden,
    isFamilyAllowed,
    familyRatingsLoading,
    watchlist,
    moodFor,
    device,
    localTitles,
    localCatalogLoading,
    serverHome,
    serverStatus,
    serverError,
    refreshServer,
    refreshLibrary,
    libraryTitles,
    onlineCatalogRevision,
  } = useApp()
  const { progress, progressFor, isEpisodeWatched } = usePlaybackProgress()
  const localEnabled = preferences.source !== 'server'
  const serverSelected = ['all', 'server'].includes(preferences.source)
  const serverEnabled = serverSelected && Boolean(serverHome)
  const [heroPalette, setHeroPalette] = useState<ArtworkPalette>()
  const [heroArt, setHeroArt] = useState<{
    url: string
    isPoster: boolean
    palette: ArtworkPalette
  } | null>(null)
  const heroArtRef = useRef<ViewRef>(null)
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [urlError, setUrlError] = useState('')
  const [urlKey, setUrlKey] = useState(0)
  const submitUrl = () => {
    const valid = parseDirectVideoUrl(urlInput)
    if (!valid) {
      setUrlError('Enter a valid http:// or https:// video URL.')
      return
    }
    setUrlError('')
    setUrlInput('')
    setUrlKey((value) => value + 1)
    navigation.navigate('Player', directPlayerParams(valid))
  }

  const open = (title: Title) => {
    warmTitleArt(title)
    navigation.push('Title', { id: title.id })
  }
  const play = usePlayTitle()

  const visibleTitle = useCallback(
    (title: Title) => !isHidden(title.id) && isFamilyAllowed(title),
    [isHidden, isFamilyAllowed],
  )
  const libraryHeroes = useMemo(
    () =>
      [
        ...(serverEnabled && serverHome?.featured ? [serverHome.featured] : []),
        ...(localEnabled ? localTitles.filter((title) => title.backdropPath) : []),
      ]
        .filter(visibleTitle)
        .slice(0, 5),
    [serverEnabled, serverHome, localEnabled, localTitles, visibleTitle],
  )

  const libraryIds = useMemo(() => new Set(libraryTitles.map((title) => title.id)), [libraryTitles])
  const continueItems = useMemo<RailItem[]>(() => {
    const ids = Object.keys(progress).reverse()
    const seen = new Set<string>()
    const items: RailItem[] = []
    for (const id of ids) {
      if (items.length >= 20) break
      const title = getTitle(id)
      const entry = progress[id]
      if (
        !title ||
        !visibleTitle(title) ||
        (!libraryIds.has(id) && !(online && pebbly.token && title.source === 'online')) ||
        !entry ||
        entry.position <= 0 ||
        entry.duration <= 0 ||
        entry.position / entry.duration >= 0.95
      )
        continue
      const key = mediaKey(title)
      if (seen.has(key)) continue
      seen.add(key)
      const shownEpisode =
        title.kind === 'series' &&
        entry.season &&
        entry.episode &&
        !(enabled.spoilers && !isEpisodeWatched(title.id, entry.season, entry.episode))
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
  }, [
    progress,
    onlineCatalogRevision,
    libraryIds,
    online,
    pebbly.token,
    visibleTitle,
    enabled.spoilers,
    isEpisodeWatched,
  ])

  const nextItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const title of libraryTitles) {
      if (items.length >= 20) break
      const entry = progress[title.id]
      if (
        !visibleTitle(title) ||
        !entry?.season ||
        !entry.episode ||
        entry.duration <= 0 ||
        entry.position / entry.duration < 0.95
      )
        continue
      const next = nextLibraryEpisode(getTitle(title.id) ?? title, entry.season, entry.episode)
      if (next)
        items.push({
          title,
          label: `S${next.season} E${next.episode}${enabled.spoilers && !isEpisodeWatched(title.id, next.season, next.episode) ? '' : ' · ' + next.name}`,
          action: 'play',
          season: next.season,
          episode: next.episode,
        })
    }
    return items
  }, [libraryTitles, progress, visibleTitle, enabled.spoilers, isEpisodeWatched])

  const watchlistItems = useMemo<RailItem[]>(() => {
    const seen = new Set<string>()
    const items: RailItem[] = []
    for (const id of watchlist) {
      if (items.length >= 20) break
      const title = getTitle(id)
      if (!title || !visibleTitle(title)) continue
      const key = mediaKey(title)
      if (seen.has(key)) continue
      seen.add(key)
      const mood = moodFor(id)
      items.push({ title, label: mood ? watchMoodOption(mood).label : undefined })
    }
    return items
  }, [watchlist, visibleTitle, moodFor, onlineCatalogRevision])

  const discover = preferences.metadataEnabled && !libraryTitles.length
  const fullHome = discover && preferences.familyLevel === 'off'
  const { metadataLanguage, metadataRegion } = preferences
  const home = useQuery({
    queryKey: queryKeys.onlineHome(metadataLanguage, metadataRegion),
    queryFn: ({ signal }) => fetchOnlineHome(metadataLanguage, metadataRegion, signal),
    enabled: active && online && fullHome,
    retry: false,
  })
  const trending = useQuery({
    queryKey: queryKeys.onlineTrending(
      preferences.metadataLanguage,
      preferences.familyLevel,
      preferences.familyRegion,
    ),
    queryFn: () => fetchOnlineTrending(false, preferences.familyLevel),
    enabled: active && online && preferences.metadataEnabled && !fullHome,
    retry: false,
  })
  const discoveryRows = useMemo(() => {
    if (!preferences.metadataEnabled) return []
    const library = new Map(libraryTitles.map((title) => [mediaKey(title), title]))
    const rows = fullHome
      ? (home.data?.rows ?? [])
      : [{ key: 'trending', title: 'Trending', items: trending.data ?? [] }]
    return rows
      .map((row) => ({
        ...row,
        items: row.items
          .map((title) => library.get(mediaKey(title)) ?? title)
          .filter(visibleTitle)
          .slice(0, 20)
          .map((title) => ({ title })),
      }))
      .filter((row) => row.items.length)
  }, [fullHome, home.data, trending.data, libraryTitles, preferences.metadataEnabled, visibleTitle])
  const heroItems = useMemo(() => {
    if (!discover || libraryHeroes.length) return libraryHeroes
    const candidates = discoveryRows.flatMap((row) => row.items.map((item) => item.title))
    const unique = new Map(candidates.map((title) => [title.id, title]))
    return [...unique.values()]
      .filter((title) => title.backdropPath || title.posterPath)
      .slice(0, 5)
  }, [discover, libraryHeroes, discoveryRows])
  const discovery = fullHome ? home : trending

  const localShelf = useMemo(
    () =>
      (localEnabled ? localTitles : [])
        .filter(visibleTitle)
        .sort((a, b) => b.addedAt - a.addedAt)
        .slice(0, 20)
        .map((title) => ({ title })),
    [localEnabled, localTitles, visibleTitle],
  )
  const serverShelves = useMemo(
    () =>
      serverEnabled
        ? serverHome?.rows.map((row) => ({
            ...row,
            items: row.items.filter(visibleTitle).map((title) => ({ title })),
          }))
        : undefined,
    [serverEnabled, serverHome, visibleTitle],
  )

  const firstHero = heroItems[0]
  const { path: firstHeroArt, url: firstHeroArtUrl } = heroArtwork(firstHero, wide)
  const firstHeroAlreadyWarm = Boolean(
    firstHero &&
      (!firstHeroArtUrl || isArtworkCached(firstHeroArtUrl)) &&
      (!firstHeroArt || cachedArtworkColor(firstHeroArt)),
  )
  const [warmedHeroId, setWarmedHeroId] = useState<string | null>(null)
  const initialCatalogPending =
    (localEnabled && localCatalogLoading) ||
    (serverSelected && serverStatus === 'loading' && !serverHome)

  useEffect(() => {
    if (
      initialCatalogPending ||
      !firstHero ||
      !online ||
      firstHeroAlreadyWarm ||
      warmedHeroId === firstHero.id
    ) {
      return
    }
    let live = true
    const finish = () => {
      if (live) setWarmedHeroId(firstHero.id)
    }
    const timer = setTimeout(finish, 2500)
    const tasks: Promise<unknown>[] = []
    if (firstHeroArtUrl) {
      tasks.push(warmArtwork(firstHeroArtUrl).catch(() => undefined))
    }
    if (firstHeroArt) {
      tasks.push(artworkColor(firstHeroArt).catch(() => undefined))
    }
    if (firstHero.logoPath) {
      tasks.push(warmArtwork(posterUrl(firstHero.logoPath, LOGO_SIZE)).catch(() => undefined))
    }
    void Promise.allSettled(tasks).then(finish)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    initialCatalogPending,
    firstHero,
    firstHeroArt,
    firstHeroArtUrl,
    firstHeroAlreadyWarm,
    warmedHeroId,
    online,
  ])

  const heroWarming = Boolean(
    !initialCatalogPending &&
      firstHero &&
      online &&
      !firstHeroAlreadyWarm &&
      warmedHeroId !== firstHero.id,
  )

  const showVideos = localEnabled && preferences.familyLevel === 'off' && device.videos.length > 0
  const hasContent =
    showVideos ||
    heroItems.length ||
    continueItems.length ||
    nextItems.length ||
    watchlistItems.length ||
    discoveryRows.length ||
    localShelf.length ||
    serverShelves?.some((row) => row.items.length)
  const awaitingCatalog =
    initialCatalogPending || heroWarming || (!hasContent && discover && discovery.isLoading)
  useDesktopHeader(
    desktop
      ? {
          title: 'Home',
          overlay: !awaitingCatalog && heroItems.length > 0 && !scrolledDown,
        }
      : undefined,
  )
  const cachedWatchlist = watchlistItems.length > 0 && homeOrder.includes('watchlist')
  const waitingForHero =
    awaitingCatalog || (cachedWatchlist && discover && discovery.isLoading && !firstHero)
  const remoteFailure =
    serverSelected && !serverHome && serverStatus === 'error'
      ? {
          message: serverError || 'Could not load the server library.',
          retry: () => void refreshServer(),
        }
      : discover && !hasContent && discovery.isError
        ? { message: 'Could not load TMDB titles.', retry: () => void discovery.refetch() }
        : null

  const openContext = (item: RailItem, continueWatching = false) => {
    setContextTarget({
      title: item.title,
      continueWatching,
      onPlay: () => play(item.title, item.season, item.episode),
    })
  }

  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (online) tasks.push(syncPebbly())
    if (serverSelected) tasks.push(refreshServer())
    if (localEnabled) tasks.push(refreshLibrary())
    if (online && preferences.metadataEnabled) tasks.push(discovery.refetch())
    await Promise.allSettled(tasks)
  }, [
    localEnabled,
    refreshLibrary,
    refreshServer,
    serverSelected,
    online,
    syncPebbly,
    preferences.metadataEnabled,
    discovery.refetch,
  ])

  const activePalette = useMemo(
    () => heroPalette ?? artworkPalette(null, colors),
    [colors, heroPalette],
  )
  const heroBackdrop =
    !awaitingCatalog && heroItems.length && heroArt ? (
      <View layout={{ height: heroHeight + insets.top, overflow: 'hidden' }}>
        <View
          layout={
            heroArt.isPoster
              ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }
              : fill
          }
        >
          <ArtworkImage url={heroArt.url} />
        </View>
        <View
          isUserInteractionEnabled={false}
          layout={fill}
          style={{
            background: artworkFadeToCanvas(
              heroArt.palette.backdrop,
              colors.backdrop,
              heroArt.isPoster ? 0.36 : 0.32,
              heroArt.isPoster ? 0.78 : 0.76,
            ),
          }}
        />
        <View
          isUserInteractionEnabled={false}
          layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 184 }}
          style={{ background: gradient([rgba(colors.backdrop, 0), rgba(colors.backdrop, 1)]) }}
        />
        <View
          isUserInteractionEnabled={false}
          layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 48 }}
          style={{ background: gradient([rgba(colors.backdrop, 0.4), rgba(colors.backdrop, 0)]) }}
        />
      </View>
    ) : undefined

  const homeRows = {
    updates: <ReleaseRows open={open} onLongPress={openContext} active={active} />,
    resume: continueItems.length ? (
      <CatalogRow
        title="Continue Watching"
        items={continueItems}
        variant="continue"
        continueWatching
        onOpen={open}
        onPlay={play}
        onLongPress={(item) => openContext(item, true)}
      />
    ) : null,
    local: localShelf.length ? (
      <CatalogRow
        title="Local Movies & Shows"
        items={localShelf}
        onOpen={open}
        onPlay={play}
        onLongPress={(item) => openContext(item)}
      />
    ) : null,
    next: nextItems.length ? (
      <CatalogRow
        title="Next Up"
        items={nextItems}
        onOpen={open}
        onPlay={play}
        onLongPress={(item) => openContext(item)}
      />
    ) : null,
    watchlist: watchlistItems.length ? (
      <CatalogRow
        title="Watchlist"
        items={watchlistItems}
        onOpen={open}
        onPlay={play}
        onLongPress={(item) => openContext(item)}
        onSeeAll={() => showTab('libraries')}
      />
    ) : null,
    discover: discoveryRows.map((row) => (
      <CatalogRow
        key={row.key}
        title={row.title}
        items={row.items}
        onOpen={open}
        onLongPress={(item) => openContext(item)}
        onSeeAll={fullHome ? undefined : () => showTab('search')}
      />
    )),
    server: serverShelves?.map((row) => (
      <CatalogRow
        key={`server-${row.key}`}
        title={row.title}
        items={row.items}
        onOpen={open}
        onPlay={play}
        onLongPress={(item) => openContext(item)}
      />
    )),
    // Desktop opens links from the top bar.
    playUrl: desktop ? null : (
      <View layout={{ marginBottom: 20, gap: 10, paddingHorizontal: pageGutter }}>
        <View layout={{ minHeight: 40, justifyContent: 'center' }}>
          <Text weight="bold" fontSize={16} color={colors.ink}>
            Play from URL
          </Text>
        </View>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            layout={{ flex: 1, minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 }}
            style={{ background: colors.surface, cornerRadius: 14 }}
          >
            <TextInput
              key={urlKey}
              defaultValue={urlInput}
              placeholder="https://example.com/video.mp4"
              onTextChanged={(change) => {
                setUrlInput(change.text)
                if (urlError) setUrlError('')
              }}
              layout={{ minHeight: 48 }}
            />
          </View>
          <View layout={{ minWidth: 88 }}>
            <Button full label="Play" size="compact" onPress={submitUrl} />
          </View>
        </View>
        {urlError ? <Notice message={urlError} /> : null}
      </View>
    ),
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.backdrop }}>
      <PullToRefresh
        onRefresh={handleRefresh}
        enabled={!contextTarget}
        indicatorTop={insets.top + 14}
        capsuleColor={activePalette.tonal}
        capsuleBorder={activePalette.border}
        stickyBackdrop={heroBackdrop}
        heroArtRef={heroArtRef}
      >
        <ScrollView
          onScroll={(event) => {
            onDockScroll(event)
            if (desktop) setScrolledDown(event.contentOffset.y >= 34)
          }}
          layout={{ flex: 1 }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={desktop}
        >
          <ScrollViewContent layout={{ paddingBottom: desktop ? 40 : 28 }}>
            {waitingForHero ? (
              <HomeSkeleton
                top={insets.top}
                heroOnly={cachedWatchlist}
                resume={continueItems.length > 0 && homeOrder.includes('resume')}
              />
            ) : heroItems.length ? (
              <HeroCarousel
                items={heroItems}
                active={active}
                onOpen={open}
                onPlay={play}
                onLongPress={(title) => setContextTarget({ title, onPlay: () => play(title) })}
                progressFor={(title) => progressFor(title.id)}
                onAmbient={setHeroPalette}
                onHeroArt={setHeroArt}
                artRef={heroArtRef}
              />
            ) : (
              <View layout={{ height: desktop ? 80 : insets.top + 24 }} />
            )}

            {(!awaitingCatalog || cachedWatchlist) &&
              homeOrder.map((key) => <Fragment key={key}>{homeRows[key]}</Fragment>)}

            {showVideos ? <DeviceVideoRow videos={device.videos} /> : null}

            {remoteFailure && !awaitingCatalog ? (
              <View layout={{ padding: 24, gap: 12 }}>
                <Text weight="medium" fontSize={16}>
                  {remoteFailure.message}
                </Text>
                {remoteFailure.retry ? (
                  <PrimaryButton label="Retry" onPress={remoteFailure.retry} />
                ) : null}
              </View>
            ) : !awaitingCatalog && !hasContent && wide && preferences.familyLevel === 'off' ? (
              <SetupCards
                title="Your next watch starts here"
                extra={{
                  icon: searchIcon,
                  title: 'Find titles',
                  status: 'Browse movies and shows',
                  onPress: () => showTab('search'),
                }}
              />
            ) : !awaitingCatalog && !hasContent ? (
              <View
                layout={{
                  minHeight: 320,
                  justifyContent: 'center',
                  gap: 18,
                  paddingHorizontal: 28,
                  paddingVertical: 48,
                }}
              >
                <Icon source={filmIcon} size={36} color={colors.muted} />
                <Text weight="bold" fontSize={30} lineHeight={36} color={colors.ink}>
                  {preferences.familyLevel !== 'off'
                    ? familyRatingsLoading
                      ? 'Checking age ratings…'
                      : 'No titles for this family setting.'
                    : 'Your next watch starts here.'}
                </Text>
                <Text weight="regular" fontSize={16} lineHeight={24} color={colors.muted}>
                  {preferences.familyLevel !== 'off'
                    ? familyRatingsLoading
                      ? 'Fetching maturity ratings for your library.'
                      : 'Titles in this library are above the current limit or unrated.'
                    : 'Find movies and shows to save to your watchlist.'}
                </Text>
                <View layout={{ alignSelf: 'flex-start', minWidth: 170 }}>
                  <PrimaryButton
                    label={
                      preferences.familyLevel !== 'off' ? 'Kids & family settings' : 'Find titles'
                    }
                    onPress={() => {
                      if (preferences.familyLevel !== 'off') {
                        openSettings('family')
                      } else {
                        showTab('search')
                      }
                    }}
                  />
                </View>
              </View>
            ) : null}
            {!awaitingCatalog && !desktop ? (
              <View layout={{ alignSelf: 'center', marginTop: 16 }}>
                <Button
                  label="Customize Home"
                  variant="tonal"
                  size="compact"
                  onPress={() => openSettings('homeLayout')}
                />
              </View>
            ) : null}
            {!desktop ? <View layout={{ height: insets.bottom + tabBarHeight + 32 }} /> : null}
          </ScrollViewContent>
        </ScrollView>
      </PullToRefresh>
      {!desktop ? <TopFade color={colors.backdrop} /> : null}
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
