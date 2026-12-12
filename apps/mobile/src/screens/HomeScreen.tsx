import { useQuery } from '@tanstack/react-query'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets, type ViewRef } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  episodeName,
  episodesFor,
  getTitle,
  nextLibraryEpisode,
  registerOnlineTitle,
  mediaKey,
  titleHasFile,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { offlineUriFor } from '@/offline-downloads'
import { cachedOnlineHome, fetchOnlineHome, getMetadataPreferences, loadOnlineTitle } from '@/online'
import { queryClient, queryKeys } from '@/query'
import { warmTitleArt } from '@/components/MediaCard'
import { artworkColor, artworkPalette, backdropUrl, cachedArtworkColor, isArtworkCached, posterUrl, warmArtwork, type ArtworkPalette } from '@/remote-image'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { canPlayOnline, useApp, usePlaybackProgress } from '@/state'
import { useTabSwitcher } from '@/tab-context'
import filmIcon from '@/assets/icons/film.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { Icon } from '@/components/Icon'
import { HomeSkeleton } from '@/components/Skeleton'
import { HeroCarousel, HERO_HEIGHT } from '@/components/HeroCarousel'
import { PrimaryButton } from '@/components/Buttons'
import { PullToRefresh } from '@/components/PullToRefresh'
import { Text } from '@/components/Text'
import { TopFade } from '@/components/TopFade'
import { artworkFadeToCanvas, gradient, rgba, useColors } from '@/theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type Stack = StackNavigationProp<RootStackParamList>

export function HomeScreen() {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { activeTab } = useTabSwitcher()
  const [focused, setFocused] = useState(() => navigation.isFocused())
  useEffect(() => {
    const focus = navigation.addListener('focus', () => setFocused(true))
    const blur = navigation.addListener('blur', () => setFocused(false))
    return () => { focus(); blur() }
  }, [navigation])
  const active = activeTab === 'home' && focused
  const { preferences, online, isHidden, isFamilyAllowed, watchlist, localTitles, localCatalogLoading, serverHome, serverStatus, serverError, refreshServer, refreshLibrary, libraryTitles, offlineDownloads, onlineCatalogRevision } = useApp()
  const { progress, progressFor } = usePlaybackProgress()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const localEnabled = preferences.mode !== 'online' && preferences.source !== 'online' && preferences.source !== 'server'
  const serverSelected = preferences.mode !== 'online' && ['all', 'server'].includes(preferences.source)
  const serverEnabled = serverSelected && Boolean(serverHome)
  const { language, region } = getMetadataPreferences()
  const [heroPalette, setHeroPalette] = useState<ArtworkPalette>()
  const [heroArt, setHeroArt] = useState<{ url: string; isPoster: boolean; palette: ArtworkPalette } | null>(null)
  const heroArtRef = useRef<ViewRef>(null)
  const [familyFeatured, setFamilyFeatured] = useState<{ key: string; titles: Title[] }>()
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)

  const homeQuery = useQuery({
    queryKey: queryKeys.onlineHome(language, region),
    queryFn: ({ signal }) => fetchOnlineHome(language, region, signal),
    enabled: onlineEnabled && online,
    initialData: () => (onlineEnabled ? cachedOnlineHome(language, region) ?? undefined : undefined),
    initialDataUpdatedAt: 0,
    retry: false,
    staleTime: 5 * 60_000,
  })

  const onlineRows = onlineEnabled ? (homeQuery.data?.rows ?? []) : []
  const onlineFeatured = onlineEnabled ? (homeQuery.data?.featured ?? []) : []
  const onlineError = onlineEnabled && homeQuery.isError && !homeQuery.data ? 'Could not load the online catalog.' : ''
  const onlineLoading = onlineEnabled && online && !homeQuery.data && homeQuery.isPending

  const open = (title: Title) => {
    if (title.source === 'online' && !getTitle(title.id)) registerOnlineTitle(title)
    warmTitleArt(title)
    navigation.push('Title', { id: title.id })
  }
  const play = (title: Title, season?: number, episode?: number) => {
    const entry = progressFor(title.id)
    const targetSeason = title.kind === 'series' ? (season ?? entry?.season ?? title.seasons?.[0]?.number ?? 1) : undefined
    const targetEpisode = title.kind === 'series'
      ? (episode ?? entry?.episode ?? (targetSeason != null ? episodesFor(title, targetSeason)[0]?.episode : undefined) ?? 1)
      : undefined
    const params = {
      id: title.id,
      season: season ?? entry?.season,
      episode: episode ?? entry?.episode,
    }
    const hasOffline = Boolean(offlineUriFor(offlineDownloads, title, targetSeason, targetEpisode))
    if (hasOffline) {
      navigation.navigate('Player', {
        id: title.id,
        season: targetSeason,
        episode: targetEpisode,
      })
    } else if (title.source === 'online' && online && canPlayOnline(preferences)) {
      if (!getTitle(title.id)) registerOnlineTitle(title)
      navigation.navigate('RemotePlayer', params)
    } else if (title.source !== 'online' && titleHasFile(title)) {
      navigation.navigate('Player', params)
    } else {
      open(title)
    }
  }

  // Family filters need the detailed certification before deciding which slides are visible.
  const featuredIds = onlineEnabled ? onlineFeatured.map((title) => title.id).join(',') : ''
  const familyFeaturedKey = `${language}:${region}:${featuredIds}`
  useEffect(() => {
    if (!active || !online || !featuredIds || preferences.familyLevel === 'off') return
    let live = true
    void (async () => {
      const titles: Title[] = []
      for (const id of featuredIds.split(',')) {
        if (!live) return
        const title = await loadOnlineTitle(id).catch(() => null)
        if (title) {
          titles.push(title)
          if (live) setFamilyFeatured({ key: familyFeaturedKey, titles: [...titles] })
        }
      }
    })()
    return () => { live = false }
  }, [active, online, featuredIds, preferences.familyLevel, familyFeaturedKey])

  const visibleTitle = useCallback((title: Title) => !isHidden(title.id) && isFamilyAllowed(title), [isHidden, isFamilyAllowed])
  const heroItems = useMemo(() => [
    ...(serverEnabled && serverHome?.featured ? [serverHome.featured] : []),
    ...(onlineEnabled ? onlineFeatured.map((title) =>
      preferences.familyLevel !== 'off' && familyFeatured?.key === familyFeaturedKey
        ? familyFeatured.titles.find((detail) => detail.id === title.id) ?? title : title
    ) : []),
    ...(localEnabled ? localTitles.filter((title) => title.backdropPath) : []),
  ].filter(visibleTitle).slice(0, 5), [serverEnabled, serverHome, onlineEnabled, onlineFeatured, localEnabled, localTitles, visibleTitle, preferences.familyLevel, familyFeatured, familyFeaturedKey])

  const libraryIds = useMemo(() => new Set(libraryTitles.map((title) => title.id)), [libraryTitles])
  const continueItems = useMemo<RailItem[]>(() => {
    const ids = Object.keys(progress).reverse()
    const items: RailItem[] = []
    for (const id of ids) {
      if (items.length >= 20) break
      const title = getTitle(id)
      const entry = progress[id]
      if (!title || !visibleTitle(title) || (title.source === 'online' ? !onlineEnabled : !libraryIds.has(id)) || !entry || entry.position <= 0 || entry.duration <= 0 || entry.position / entry.duration >= 0.95) continue
      const label = title.kind === 'series' && entry.season && entry.episode
        ? `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`
        : title.year ? `Movie · ${title.year}` : 'Movie'
      items.push({ title, label, progress: entry.position / entry.duration, action: 'play' })
    }
    return items
  }, [progress, onlineCatalogRevision, libraryIds, onlineEnabled, visibleTitle])

  const nextItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const title of libraryTitles) {
      if (items.length >= 20) break
      const entry = progress[title.id]
      if (!visibleTitle(title) || !entry?.season || !entry.episode || entry.duration <= 0 || entry.position / entry.duration < 0.95) continue
      const next = nextLibraryEpisode(getTitle(title.id) ?? title, entry.season, entry.episode)
      if (next) items.push({ title, label: `S${next.season} E${next.episode} · ${next.name}`, action: 'play', season: next.season, episode: next.episode })
    }
    return items
  }, [libraryTitles, progress, visibleTitle])

  const watchlistItems = useMemo<RailItem[]>(() => {
    const local = preferences.mode === 'online' ? null : new Map(localTitles.map((title) => [mediaKey(title), title]))
    const seen = new Set<string>()
    const items: RailItem[] = []
    for (const id of watchlist) {
      if (items.length >= 20) break
      const base = getTitle(id)
      if (!base) continue
      const title = local ? (local.get(mediaKey(base)) ?? base) : base
      if (preferences.mode === 'local' && (title.source !== 'local' || !titleHasFile(title))) continue
      if (preferences.mode === 'online' && title.source !== 'online') continue
      if (isHidden(title.id) || !isFamilyAllowed(title)) continue
      const key = mediaKey(title)
      if (seen.has(key)) continue
      seen.add(key)
      items.push({ title })
    }
    return items
  }, [watchlist, isHidden, isFamilyAllowed, onlineCatalogRevision, localTitles, preferences.mode])

  const localShelf = useMemo(() => (localEnabled ? localTitles : []).filter(visibleTitle)
    .sort((a, b) => b.addedAt - a.addedAt).slice(0, 20).map((title) => ({ title })), [localEnabled, localTitles, visibleTitle])
  const serverShelves = useMemo(() => serverEnabled ? serverHome?.rows.map((row) => ({
    ...row,
    items: row.items.filter(visibleTitle).map((title) => ({ title })),
  })) : undefined, [serverEnabled, serverHome, visibleTitle])
  const onlineShelves = useMemo(() => onlineEnabled ? onlineRows.map((row) => ({
    ...row,
    items: row.items.filter(visibleTitle).map((title) => ({ title })),
  })) : [], [onlineEnabled, onlineRows, visibleTitle])

  const firstHero = heroItems[0]
  const firstHeroArt = firstHero?.posterPath || firstHero?.backdropPath
  const firstHeroArtUrl = firstHero?.posterPath
    ? posterUrl(firstHero.posterPath)
    : firstHero?.backdropPath
      ? backdropUrl(firstHero.backdropPath)
      : undefined
  const firstHeroAlreadyWarm = Boolean(
    firstHero &&
    (!firstHeroArtUrl || isArtworkCached(firstHeroArtUrl)) &&
    (firstHero.source !== 'online' || firstHero.onlineDetailsLoaded) &&
    (!firstHeroArt || cachedArtworkColor(firstHeroArt)),
  )
  const [warmedHeroId, setWarmedHeroId] = useState<string | null>(null)
  const initialCatalogPending =
    (localEnabled && localCatalogLoading) ||
    onlineLoading ||
    (serverSelected && serverStatus === 'loading' && !serverHome)

  useEffect(() => {
    if (initialCatalogPending || !firstHero || !online || firstHeroAlreadyWarm || warmedHeroId === firstHero.id) {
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
    if (firstHero.source === 'online' && !firstHero.onlineDetailsLoaded) {
      tasks.push(
        queryClient.prefetchQuery({
          queryKey: queryKeys.onlineTitle(firstHero.id, language, region),
          queryFn: () => loadOnlineTitle(firstHero.id),
          staleTime: 10 * 60_000,
        }).then(() => {
          const detailed = queryClient.getQueryData<Title | null>(queryKeys.onlineTitle(firstHero.id, language, region))
          if (detailed?.logoPath) {
            return warmArtwork(posterUrl(detailed.logoPath, 'w500')).catch(() => undefined)
          }
        }).catch(() => undefined),
      )
    } else if (firstHero.logoPath) {
      tasks.push(warmArtwork(posterUrl(firstHero.logoPath, 'w500')).catch(() => undefined))
    }
    void Promise.allSettled(tasks).then(finish)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [initialCatalogPending, firstHero, firstHeroArt, firstHeroArtUrl, firstHeroAlreadyWarm, warmedHeroId, online, language, region])

  const heroWarming = Boolean(
    !initialCatalogPending &&
    firstHero &&
    online &&
    !firstHeroAlreadyWarm &&
    warmedHeroId !== firstHero.id,
  )

  const hasContent = heroItems.length || continueItems.length || nextItems.length || watchlistItems.length ||
    localShelf.length || serverShelves?.some((row) => row.items.length) || onlineShelves.some((row) => row.items.length)
  const awaitingCatalog = initialCatalogPending || heroWarming
  const remoteFailure = serverSelected && !serverHome && serverStatus === 'error'
    ? { message: serverError || 'Could not load the server library.', retry: () => void refreshServer() }
    : onlineError
      ? { message: onlineError, retry: () => void homeQuery.refetch() }
      : onlineEnabled && !online && !hasContent
        ? { message: 'Connect to the internet to load online titles.' }
        : null

  const openContext = (item: RailItem, continueWatching = false) => {
    setContextTarget({
      title: item.title,
      continueWatching,
      onPlay: () => play(item.title, item.season, item.episode),
    })
  }

  const refetchOnlineHome = homeQuery.refetch
  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (onlineEnabled && online) tasks.push(refetchOnlineHome({ cancelRefetch: false }))
    if (serverSelected) tasks.push(refreshServer())
    if (localEnabled) tasks.push(refreshLibrary())
    await Promise.allSettled(tasks)
  }, [localEnabled, online, onlineEnabled, refetchOnlineHome, refreshLibrary, refreshServer, serverSelected])

  const activePalette = useMemo(
    () => heroPalette ?? artworkPalette(null, colors),
    [colors, heroPalette],
  )
  const backdropTint = activePalette.backdrop
  const heroBackdrop = !awaitingCatalog && heroItems.length && heroArt ? (
    <View layout={{ height: HERO_HEIGHT + insets.top, overflow: 'hidden' }}>
      <View layout={heroArt.isPoster ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 } : fill}>
        <ArtworkImage url={heroArt.url} />
      </View>
      <View
        isUserInteractionEnabled={false}
        layout={fill}
        style={{
          background: artworkFadeToCanvas(
            heroArt.palette.backdrop,
            colors.canvas,
            heroArt.isPoster ? 0.36 : 0.32,
            heroArt.isPoster ? 0.78 : 0.76,
          ),
        }}
      />
      <View
        isUserInteractionEnabled={false}
        layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 184 }}
        style={{ background: gradient([rgba(colors.canvas, 0), rgba(colors.canvas, 1)]) }}
      />
      <View
        isUserInteractionEnabled={false}
        layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 48 }}
        style={{ background: gradient([rgba('#000000', 0.4), rgba('#000000', 0)]) }}
      />
    </View>
  ) : undefined

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PullToRefresh
        onRefresh={handleRefresh}
        enabled={!contextTarget}
        indicatorTop={insets.top + 14}
        topTint={backdropTint}
        capsuleColor={activePalette.tonal}
        capsuleBorder={activePalette.border}
        stickyBackdrop={heroBackdrop}
        heroArtRef={heroArtRef}
      >
        <ScrollView
          layout={{ flex: 1 }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
        >
        <ScrollViewContent layout={{ paddingBottom: 28 }}>
          {awaitingCatalog ? <HomeSkeleton top={insets.top} /> : heroItems.length ? (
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
            <View layout={{ height: insets.top + 24 }} />
          )}

          {!awaitingCatalog && continueItems.length ? (
            <CatalogRow
              title="Continue Watching"
              items={continueItems}
              variant="continue"
              continueWatching
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item, true)}
            />
          ) : null}
          {!awaitingCatalog && nextItems.length ? (
            <CatalogRow
              title="Next Up"
              items={nextItems}
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item)}
            />
          ) : null}
          {!awaitingCatalog && watchlistItems.length ? (
            <CatalogRow
              title="Watchlist"
              items={watchlistItems}
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item)}
              onSeeAll={() => navigation.navigate('Watchlist')}
            />
          ) : null}
          {!awaitingCatalog && localShelf.length ? (
            <CatalogRow
              title="Local Movies & Shows"
              items={localShelf}
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item)}
            />
          ) : null}
          {!awaitingCatalog ? serverShelves?.map((row) => (
            <CatalogRow
              key={`server-${row.key}`}
              title={row.title}
              items={row.items}
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item)}
            />
          )) : null}
          {!awaitingCatalog ? onlineShelves.map((row) => (
            <CatalogRow
              key={row.key}
              title={row.title}
              items={row.items}
              onOpen={open}
              onPlay={play}
              onLongPress={(item) => openContext(item)}
              onSeeAll={() => navigation.navigate('OnlineList', { key: row.key })}
            />
          )) : null}

          {remoteFailure && !awaitingCatalog ? (
            <View layout={{ padding: 24, gap: 12 }}>
              <Text weight="medium" fontSize={16}>{remoteFailure.message}</Text>
              {remoteFailure.retry ? <PrimaryButton label="Retry" onPress={remoteFailure.retry} /> : null}
            </View>
          ) : !awaitingCatalog && !hasContent ? (
            <View layout={{ minHeight: 320, justifyContent: 'center', gap: 18, paddingHorizontal: 28, paddingVertical: 48 }}>
              <Icon source={filmIcon} size={36} color={colors.muted} />
              <Text weight="bold" fontSize={30} lineHeight={36} color={colors.ink}>
                {preferences.familyLevel !== 'off' ? 'No titles for this family setting.' : 'Your next watch starts here.'}
              </Text>
              <Text weight="regular" fontSize={16} lineHeight={24} color={colors.muted}>
                {preferences.familyLevel !== 'off'
                  ? 'Everything in this library is above the Kids & family limit or has no age rating.'
                  : 'Connect a media folder to bring your movies and shows into Flux.'}
              </Text>
              <View layout={{ alignSelf: 'flex-start', minWidth: 170 }}>
                <PrimaryButton
                  label={preferences.familyLevel !== 'off' ? 'Kids & family settings' : 'Add media folders'}
                  onPress={() => navigation.push('SettingsPage', { page: preferences.familyLevel !== 'off' ? 'family' : 'folders' })}
                />
              </View>
            </View>
          ) : null}
          <View layout={{ height: insets.bottom + 88 }} />
        </ScrollViewContent>
        </ScrollView>
      </PullToRefresh>
      <TopFade color={colors.canvas} />
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
