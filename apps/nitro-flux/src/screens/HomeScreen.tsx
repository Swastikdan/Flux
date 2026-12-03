import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo } from 'react'
import {
  catalog,
  episodeName,
  featuredIds,
  getTitle,
  movies,
  nextUpSeed,
  relatedTitles,
  shows,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { CatalogRow, type RailItem } from '../components/CatalogRow'
import { HeroCarousel } from '../components/HeroCarousel'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function HomeScreen() {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { progress, progressFor, isHidden, isFamilyAllowed } = useApp()

  const open = (title: Title) => navigation.navigate('Title', { id: title.id })
  const play = (title: Title, season?: number, episode?: number) => {
    const entry = progressFor(title.id)
    navigation.navigate('Player', {
      id: title.id,
      season: season ?? entry?.season,
      episode: episode ?? entry?.episode,
    })
  }

  const visible = useMemo(
    () => catalog.filter((title) => !isHidden(title.id) && isFamilyAllowed(title)),
    [isHidden, isFamilyAllowed],
  )

  const featured = useMemo(
    () => featuredIds.map(getTitle).filter((title): title is Title => Boolean(title)),
    [],
  )

  const continueItems = useMemo<RailItem[]>(() => {
    const order = ['dune-part-two', 'severance', 'the-bear', 'past-lives', 'the-last-of-us']
    const items: RailItem[] = []
    for (const id of order) {
      const title = getTitle(id)
      const entry = progress[id]
      if (!title || !entry || entry.position <= 0 || entry.position / entry.duration >= 0.95) continue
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
      if (!title) continue
      items.push({
        title,
        label: `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`,
        action: 'play',
        season: entry.season,
        episode: entry.episode,
      })
    }
    return items
  }, [])

  const movieItems = useMemo<RailItem[]>(() => movies.map((title) => ({ title })), [])
  const showItems = useMemo<RailItem[]>(() => shows.map((title) => ({ title })), [])
  const trending = useMemo<RailItem[]>(
    () => [...visible].sort((a, b) => b.rating - a.rating || b.year - a.year).slice(0, 12).map((title) => ({ title })),
    [visible],
  )
  const recentlyAdded = useMemo<RailItem[]>(
    () => [...visible].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12).map((title) => ({ title })),
    [visible],
  )
  const forYou = useMemo<RailItem[]>(() => {
    const severance = getTitle('severance')
    return severance ? relatedTitles(severance, 12).map((title) => ({ title })) : []
  }, [])
  const newMovies = useMemo<RailItem[]>(
    () => [...movies].sort((a, b) => b.year - a.year).slice(0, 12).map((title) => ({ title })),
    [],
  )

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        <ScrollViewContent layout={{ paddingBottom: 30 }}>
          <HeroCarousel items={featured} onOpen={open} onPlay={play} progressFor={(title) => progressFor(title.id)} />
          {continueItems.length > 0 ? (
            <View layout={{ paddingTop: 4 }}>
              <CatalogRow
                title="Continue Watching"
                items={continueItems}
                variant="wide"
                onOpen={open}
                onPlay={play}
                onSeeAll={() => navigation.navigate('Browse', { key: 'continue' })}
              />
            </View>
          ) : null}
          <CatalogRow title="Next Up" items={nextItems} variant="wide" onOpen={open} onPlay={play} />
          <CatalogRow title="Movies" items={movieItems} onOpen={open} onSeeAll={() => navigation.navigate('Browse', { key: 'movies' })} />
          <CatalogRow title="TV Shows" items={showItems} onOpen={open} onSeeAll={() => navigation.navigate('Browse', { key: 'shows' })} />
          <CatalogRow title="Trending Now" items={trending} onOpen={open} onSeeAll={() => navigation.navigate('Browse', { key: 'trending' })} />
          <CatalogRow title="Because You Watched Severance" items={forYou} onOpen={open} />
          <CatalogRow title="Recently Added" items={recentlyAdded} onOpen={open} onSeeAll={() => navigation.navigate('Browse', { key: 'new' })} />
          <CatalogRow title="New Releases" items={newMovies} onOpen={open} />
          <View layout={{ height: insets.bottom + 14 }} />
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
