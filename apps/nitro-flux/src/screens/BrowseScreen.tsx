import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo } from 'react'
import { EmptyState } from '../components/EmptyState'
import { GridCard } from '../components/MediaCard'
import { PageHeader } from '../components/Screen'
import {
  episodeName,
  getTitle,
  nextLibraryEpisode,
  type Title,
} from '../data/catalog'
import type { BrowseKey, RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const labels: Record<BrowseKey, { title: string; subtitle: string }> = {
  movies: { title: 'Movies', subtitle: 'Every film in your library' },
  shows: { title: 'TV Shows', subtitle: 'Every series in your library' },
  trending: { title: 'Trending today', subtitle: 'What everyone is watching this week' },
  popular: { title: 'Popular', subtitle: 'The titles everyone is talking about' },
  'top-rated': { title: 'Top rated', subtitle: 'The best of the catalog' },
  airing: { title: 'Airing now', subtitle: 'Shows with new episodes this week' },
  new: { title: 'Recently Added', subtitle: 'The newest arrivals in your library' },
  continue: { title: 'Continue Watching', subtitle: 'Pick up where you left off' },
  next: { title: 'Next Up', subtitle: 'The next episode of every show you started' },
}

export function BrowseScreen({ route }: { route: { params: { key: BrowseKey } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { progress, progressFor, libraryTitles } = useApp()
  const key = route.params.key
  const label = labels[key] ?? labels.movies

  const items = useMemo(() => {
    if (key === 'movies') return libraryTitles.filter((title) => title.kind === 'movie')
    if (key === 'shows') return libraryTitles.filter((title) => title.kind === 'series')
    if (key === 'trending') return [...libraryTitles].sort((a, b) => b.rating - a.rating)
    if (key === 'popular') return [...libraryTitles].sort((a, b) => b.addedAt - a.addedAt)
    if (key === 'top-rated') return [...libraryTitles].sort((a, b) => b.rating - a.rating)
    if (key === 'airing') return libraryTitles.filter((title) => title.kind === 'series')
    if (key === 'new') return [...libraryTitles].sort((a, b) => b.addedAt - a.addedAt)
    if (key === 'next') return libraryTitles.filter((title) => {
      const entry = progress[title.id]
      return entry?.season && entry.episode && entry.duration > 0 && entry.position / entry.duration >= 0.95 &&
        nextLibraryEpisode(getTitle(title.id) ?? title, entry.season, entry.episode)
    })
    return Object.entries(progress)
      .filter(([, entry]) => entry.position > 0 && entry.position / entry.duration < 0.95)
      .map(([id]) => getTitle(id))
      .filter((title): title is Title => Boolean(title))
  }, [key, progress, libraryTitles])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={label.title} subtitle={label.subtitle} onBack={() => navigation.goBack()} />
      {items.length ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
            {items.map((title) => {
              const entry = progressFor(title.id)
              const next = key === 'next' && entry?.season && entry.episode ? nextLibraryEpisode(getTitle(title.id) ?? title, entry.season, entry.episode) : undefined
              return (
                <GridCard
                  key={title.id}
                  title={title}
                  subtitle={next ? `S${next.season} E${next.episode} · ${episodeName(title, next.season, next.episode)}` : undefined}
                  progress={entry ? entry.position / entry.duration : undefined}
                  onPress={() => navigation.push('Title', { id: title.id })}
                />
              )
            })}
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <EmptyState title="Nothing here yet" message="Titles you add to your library will show up here." />
      )}
    </View>
  )
}
