import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useState } from 'react'
import calendarIcon from '../assets/icons/calendar.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import {
  dayLabel,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { loadOnlineTitle, onlineId } from '../online'
import { useApp } from '../state'
import { getTitle } from '../data/catalog'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

type Entry = {
  id: string
  title: Title
  season: number
  episode: number
  date: string
  name: string
}

export function CalendarScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()

  const { libraryTitles, watchlist, progress } = useApp()
  const [entries, setEntries] = useState<Entry[]>([])
  useEffect(() => {
    let active = true
    const ids = [...new Set([
      ...watchlist, ...Object.keys(progress),
      ...libraryTitles.filter((title) => title.kind === 'series').map((title) => title.id),
    ])]
    void Promise.allSettled(ids.map(async (id) => {
      const title = getTitle(id)
      const online = id.startsWith('online-tv-') ? await loadOnlineTitle(id) :
        title?.kind === 'series' && title.tmdbId > 0 ? await loadOnlineTitle(onlineId('tv', title.tmdbId)) : null
      return online?.nextEpisode ? { id, title: title ?? online, ...online.nextEpisode } : null
    })).then((results) => {
      if (active) setEntries(results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []))
    })
    return () => { active = false }
  }, [watchlist, progress, libraryTitles])

  const grouped = new Map<string, Entry[]>()
  for (const entry of entries) grouped.set(entry.date, [...(grouped.get(entry.date) ?? []), entry])
  const sections = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Episode calendar" subtitle="New episodes from your saved shows" onBack={() => navigation.goBack()} />
      {sections.length ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 30 }}>
            {sections.map(([date, entries]) => {
              const label = dayLabel(date)
              return (
                <View key={date} layout={{ gap: 8, paddingTop: 16 }}>
                  <View layout={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                    <Text weight="bold" fontSize={17} color={label.past ? colors.muted : colors.ink}>{label.name}</Text>
                    <Text weight="medium" fontSize={13} color={colors.muted}>{label.date}</Text>
                  </View>
                  {entries.map((entry) => (
                    <Pressable
                      key={entry.id}
                      onPress={() => navigation.push('Title', { id: entry.title.id })}
                      layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 }}
                      style={{ background: colors.surface, cornerRadius: 16, opacity: label.past ? 0.7 : 1 }}
                    >
                      <Poster title={entry.title} width={44} height={66} radius={8} />
                      <View layout={{ flex: 1, gap: 5 }}>
                        <Text weight="bold" fontSize={15} numberOfLines={1} color={colors.ink}>{entry.title.name}</Text>
                        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <View layout={{ paddingHorizontal: 6, paddingVertical: 2 }} style={{ background: colors.hover, cornerRadius: 6 }}>
                            <Text weight="bold" fontSize={10.5} color={colors.muted}>{`S${entry.season} · E${entry.episode}`}</Text>
                          </View>
                          <Text weight="regular" fontSize={12} numberOfLines={1} color={colors.muted} layout={{ flex: 1 }}>
                            {entry.name}
                          </Text>
                        </View>
                      </View>
                      <Icon source={chevronRight} size={18} color={colors.muted} />
                    </Pressable>
                  ))}
                </View>
              )
            })}
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <EmptyState icon={calendarIcon} title="Nothing scheduled" message="Save TV shows to your library and their upcoming episodes will show up here." />
      )}
    </View>
  )
}
