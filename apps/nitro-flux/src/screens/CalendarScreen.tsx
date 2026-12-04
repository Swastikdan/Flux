import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo } from 'react'
import calendarIcon from '../assets/icons/calendar.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import {
  dateFromOffset,
  dayLabel,
  episodeName,
  getTitle,
  upcomingEpisodes,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

type Entry = {
  id: string
  title: Title
  season: number
  episode: number
  date: string
}

export function CalendarScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()

  const sections = useMemo(() => {
    const entries: Entry[] = upcomingEpisodes.map((entry) => {
      const title = getTitle(entry.titleId)
      return title ? { id: `${entry.titleId}-${entry.season}-${entry.episode}`, title, season: entry.season, episode: entry.episode, date: dateFromOffset(entry.offset) } : null
    }).filter((entry): entry is Entry => Boolean(entry))
    const grouped = new Map<string, Entry[]>()
    for (const entry of entries) {
      const list = grouped.get(entry.date) ?? []
      list.push(entry)
      grouped.set(entry.date, list)
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [])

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
                            {episodeName(entry.title, entry.season, entry.episode)}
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
