import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  episodeName,
  featuredIds,
  getTitle,
  movies,
  nextUpSeed,
  shows,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { fetchOnlineHome, type OnlineHomeRow } from '../online'
import { useApp } from '../state'
import { CatalogRow, type RailItem } from '../components/CatalogRow'
import { HeroCarousel } from '../components/HeroCarousel'
import { Text } from '../components/Text'
import { TopFade } from '../components/TopFade'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function HomeScreen() {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { preferences, progress, progressFor, isHidden, isFamilyAllowed, watchlist, localTitles, serverHome, serverTitles } = useApp()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const localEnabled = preferences.mode !== 'online' && preferences.source !== 'online'
  const serverEnabled = preferences.mode !== 'online' && preferences.source !== 'online' && Boolean(serverHome)
  const [onlineRows, setOnlineRows] = useState<OnlineHomeRow[]>([])
  const [onlineFeatured, setOnlineFeatured] = useState<Title[]>([])
  useEffect(() => {
    if (!onlineEnabled) {
      setOnlineRows([])
      setOnlineFeatured([])
      return
    }
    let live = true
    void fetchOnlineHome()
      .then((home) => {
        if (!live) return
        setOnlineRows(home.rows)
        setOnlineFeatured(home.featured)
      })
      .catch(() => {})
    return () => { live = false }
  }, [onlineEnabled])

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

  const featured = useMemo(
    () => featuredIds
      .map(getTitle)
      .filter((title): title is Title => Boolean(title))
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title)),
    [isHidden, isFamilyAllowed],
  )

  const heroItems = useMemo(() => {
    const localFeatured = localEnabled ? featured : []
    const serverFeatured = serverEnabled && serverHome?.featured ? [serverHome.featured] : []
    const extras = [...serverFeatured, ...onlineFeatured]
    if (!extras.length) return localFeatured
    if (!localFeatured.length) return extras.slice(0, 5)
    const merged: Title[] = []
    let local = 0
    let extra = 0
    while (merged.length < 5 && (local < localFeatured.length || extra < extras.length)) {
      if (local < localFeatured.length) merged.push(localFeatured[local++]!)
      if (merged.length >= 5) break
      if (extra < extras.length) merged.push(extras[extra++]!)
    }
    return merged
  }, [featured, onlineFeatured, localEnabled, serverEnabled, serverHome])

  const continueItems = useMemo<RailItem[]>(() => {
    const ids = [
      ...['dune-part-two', 'severance', 'the-bear', 'past-lives', 'the-last-of-us'],
      ...Object.keys(progress),
    ]
    const items: RailItem[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) continue
      seen.add(id)
      const title = getTitle(id)
      const entry = progress[id]
      if (!title || !entry || entry.position <= 0 || entry.duration <= 0 || entry.position / entry.duration >= 0.95) continue
      const label = title.kind === 'series' && entry.season && entry.episode
        ? `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`
        : `Movie · ${title.year}`
      items.push({ title, label, progress: entry.position / entry.duration, action: 'play' })
    }
    return items
  }, [progress])

  const nextItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const entry of nextUpSeed) {
      const title = getTitle(entry.titleId)
      if (!title || isHidden(title.id) || !isFamilyAllowed(title)) continue
      items.push({
        title,
        label: `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`,
        action: 'play',
        season: entry.season,
        episode: entry.episode,
      })
    }
    return items
  }, [isHidden, isFamilyAllowed])

  const watchlistItems = useMemo<RailItem[]>(
    () => watchlist
      .map(getTitle)
      .filter((title): title is Title => Boolean(title))
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .map((title) => ({ title })),
    [watchlist, isHidden, isFamilyAllowed],
  )

  const serverMovies = serverEnabled ? serverTitles.filter((title) => title.kind === 'movie') : []
  const serverShows = serverEnabled ? serverTitles.filter((title) => title.kind === 'series') : []

  const recentMovies = useMemo<RailItem[]>(
    () => [...movies, ...localTitles, ...serverMovies]
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, 20)
      .map((title) => ({ title })),
    [isHidden, isFamilyAllowed, localTitles, serverMovies],
  )

  const recentShows = useMemo<RailItem[]>(
    () => [...shows, ...serverShows]
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, 20)
      .map((title) => ({ title })),
    [isHidden, isFamilyAllowed, serverShows],
  )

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

          {localEnabled ? (
            <>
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
          {recentShows.length ? (
            <CatalogRow
              title="Recently added shows"
              items={recentShows}
              onOpen={open}
              onPlay={play}
            />
          ) : null}
            </>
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
          {onlineRows.map((row) => (
            <CatalogRow
              key={row.key}
              title={row.title}
              items={row.items.map((title) => ({ title }))}
              onOpen={open}
              onPlay={play}
              onSeeAll={() => navigation.navigate('OnlineList', { key: row.key })}
            />
          ))}

          {!continueItems.length && !recentMovies.length && !recentShows.length && !onlineRows.length && !serverHome && !heroItems.length ? (
            <View layout={{ minHeight: 320, justifyContent: 'center', gap: 20, paddingHorizontal: 28, paddingVertical: 48 }}>
              <Text weight="bold" fontSize={30} lineHeight={36} color={colors.ink}>
                Your next watch starts here.
              </Text>
              <Text weight="regular" fontSize={16} lineHeight={24} color={colors.muted}>
                Add a media folder and Flux will bring your movies and shows together here.
              </Text>
            </View>
          ) : null}
          <View layout={{ height: insets.bottom + 14 }} />
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
