import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  episodeName,
  getTitle,
  nextLibraryEpisode,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { fetchOnlineHome, type OnlineHomeRow } from '../online'
import { useApp } from '../state'
import { CatalogRow, type RailItem } from '../components/CatalogRow'
import { HomeSkeleton } from '../components/Skeleton'
import { HeroCarousel } from '../components/HeroCarousel'
import { PrimaryButton } from '../components/Buttons'
import { Text } from '../components/Text'
import { TopFade } from '../components/TopFade'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function HomeScreen() {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { preferences, progress, progressFor, isHidden, isFamilyAllowed, watchlist, localTitles, serverHome, serverStatus, libraryTitles, onlineCatalogRevision } = useApp()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const localEnabled = preferences.mode !== 'online' && preferences.source !== 'online' && preferences.source !== 'server'
  const serverEnabled = preferences.mode !== 'online' && ['all', 'server'].includes(preferences.source) && Boolean(serverHome)
  const [onlineRows, setOnlineRows] = useState<OnlineHomeRow[]>([])
  const [onlineFeatured, setOnlineFeatured] = useState<Title[]>([])
  const [onlineError, setOnlineError] = useState('')
  const [onlineLoading, setOnlineLoading] = useState(onlineEnabled)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!onlineEnabled) {
      setOnlineRows([])
      setOnlineFeatured([])
      return
    }
    setOnlineLoading(true)
    setOnlineError('')
    let live = true
    void fetchOnlineHome()
      .then((home) => {
        if (!live) return
        setOnlineRows(home.rows)
        setOnlineFeatured(home.featured)
      })
      .catch(() => { if (live) setOnlineError('Could not load the online catalog.') })
      .finally(() => { if (live) setOnlineLoading(false) })
    return () => { live = false }
  }, [onlineEnabled, retry])

  const open = (title: Title) => navigation.navigate('Title', { id: title.id })
  const play = (title: Title, season?: number, episode?: number) => {
    const entry = progressFor(title.id)
    const params = {
      id: title.id,
      season: season ?? entry?.season,
      episode: episode ?? entry?.episode,
    }
    if (title.source === 'online') navigation.navigate('RemotePlayer', params)
    else navigation.navigate('Player', params)
  }

  const visibleTitle = (title: Title) => !isHidden(title.id) && isFamilyAllowed(title)
  const heroItems = [
    ...(serverEnabled && serverHome?.featured ? [serverHome.featured] : []),
    ...(onlineEnabled ? onlineFeatured : []),
    ...(localEnabled ? localTitles.filter((title) => title.backdropPath) : []),
  ].filter(visibleTitle).slice(0, 5)

  const continueItems = useMemo<RailItem[]>(() => {
    const ids = Object.keys(progress).reverse()
    const items: RailItem[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) continue
      seen.add(id)
      const title = getTitle(id)
      const entry = progress[id]
      if (!title || !visibleTitle(title) || (title.source === 'online' ? !onlineEnabled : !libraryTitles.some((item) => item.id === id)) || !entry || entry.position <= 0 || entry.duration <= 0 || entry.position / entry.duration >= 0.95) continue
      const label = title.kind === 'series' && entry.season && entry.episode
        ? `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`
        : title.year ? `Movie · ${title.year}` : 'Movie'
      items.push({ title, label, progress: entry.position / entry.duration, action: 'play' })
    }
    return items
  }, [progress, onlineCatalogRevision, libraryTitles, onlineEnabled, isHidden, isFamilyAllowed])

  const nextItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const title of libraryTitles) {
      const entry = progress[title.id]
      if (!visibleTitle(title) || !entry?.season || !entry.episode || entry.duration <= 0 || entry.position / entry.duration < 0.95) continue
      const next = nextLibraryEpisode(getTitle(title.id) ?? title, entry.season, entry.episode)
      if (next) items.push({ title, label: `S${next.season} E${next.episode} · ${next.name}`, action: 'play', season: next.season, episode: next.episode })
    }
    return items
  }, [libraryTitles, progress, isHidden, isFamilyAllowed])

  const watchlistItems = useMemo<RailItem[]>(
    () => watchlist
      .map(getTitle)
      .filter((title): title is Title => Boolean(title))
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .map((title) => ({ title })),
    [watchlist, isHidden, isFamilyAllowed, onlineCatalogRevision, libraryTitles],
  )

  const recentMovies = (localEnabled ? localTitles : []).filter(visibleTitle)
    .sort((a, b) => b.addedAt - a.addedAt).slice(0, 20).map((title) => ({ title }))

  const awaitingCatalog = !heroItems.length && !libraryTitles.length && !onlineRows.length && !onlineError &&
    ((onlineEnabled && onlineLoading) ||
      (serverStatus === 'loading' && !serverHome && preferences.mode !== 'online' && ['all', 'server'].includes(preferences.source)))
  if (awaitingCatalog) {
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
        <TopFade />
        <HomeSkeleton top={insets.top + 24} />
      </View>
    )
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TopFade />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        <ScrollViewContent layout={{ paddingBottom: 28 }}>
          {heroItems.length ? (
            <HeroCarousel
              items={heroItems}
              onOpen={open}
              onPlay={play}
              progressFor={(title) => progressFor(title.id)}
            />
          ) : (
            <View layout={{ height: insets.top + 24 }} />
          )}

          {continueItems.length ? (
            <CatalogRow
              title="Continue watching"
              items={continueItems}
              variant="continue"
              continueWatching
              onOpen={open}
              onPlay={play}
            />
          ) : null}
          {nextItems.length ? (
            <CatalogRow
              title="Next up"
              items={nextItems}
              onOpen={open}
              onPlay={play}
            />
          ) : null}
          {watchlistItems.length ? (
            <CatalogRow
              title="Watchlist"
              items={watchlistItems}
              onOpen={open}
              onPlay={play}
            />
          ) : null}
          {recentMovies.length ? (
            <CatalogRow
              title="Recently added movies"
              items={recentMovies}
              onOpen={open}
              onPlay={play}
            />
          ) : null}
          {serverEnabled && serverHome ? serverHome.rows.map((row) => (
            <CatalogRow
              key={`server-${row.key}`}
              title={row.title}
              items={row.items
                .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
                .map((title) => ({ title }))}
              onOpen={open}
              onPlay={play}
            />
          )) : null}
          {onlineEnabled && onlineRows.map((row) => (
            <CatalogRow
              key={row.key}
              title={row.title}
              items={row.items.filter(visibleTitle).map((title) => ({ title }))}
              onOpen={open}
              onPlay={play}
              onSeeAll={() => navigation.navigate('OnlineList', { key: row.key })}
            />
          ))}

          {onlineEnabled && onlineError ? (
            <View layout={{ padding: 24, gap: 12 }}>
              <Text weight="medium" fontSize={16}>{onlineError}</Text>
              <PrimaryButton label="Retry" onPress={() => setRetry((value) => value + 1)} />
            </View>
          ) : !heroItems.length && !libraryTitles.length && !onlineRows.length ? (
            <View layout={{ padding: 24 }}>
              <Text weight="medium" fontSize={16}>No titles available</Text>
            </View>
          ) : null}
          <View layout={{ height: insets.bottom + 14 }} />
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
