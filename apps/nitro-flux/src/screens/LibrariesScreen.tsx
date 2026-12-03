import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import arrowUpDownIcon from '../assets/icons/arrow-up-down.svg'
import slidersIcon from '../assets/icons/sliders.svg'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { TabHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { allTitles, collections, movies, shows, type Title } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type LibraryTab = 'all' | 'movies' | 'shows' | 'collections'
type SortMode = 'recent' | 'title' | 'rating'

type Stack = StackNavigationProp<RootStackParamList>

const tabOptions: { value: LibraryTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movies', label: 'Movies' },
  { value: 'shows', label: 'TV Shows' },
  { value: 'collections', label: 'Collections' },
]

export function LibrariesScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { isHidden, isFamilyAllowed, progressFor } = useApp()
  const [tab, setTab] = useState<LibraryTab>('all')
  const [sort, setSort] = useState<SortMode>('recent')
  const [unwatchedOnly, setUnwatchedOnly] = useState(false)

  const visible = useMemo(() => {
    const base = tab === 'movies' ? movies : tab === 'shows' ? shows : allTitles
    const filtered = base
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .filter((title) => {
        if (!unwatchedOnly) return true
        const entry = progressFor(title.id)
        return !entry || entry.position / entry.duration < 0.95
      })
    return [...filtered].sort((a, b) => {
      if (sort === 'title') return a.name.localeCompare(b.name)
      if (sort === 'rating') return b.rating - a.rating
      return b.addedAt - a.addedAt
    })
  }, [tab, sort, unwatchedOnly, isHidden, isFamilyAllowed, progressFor])

  const open = (title: Title) => navigation.navigate('Title', { id: title.id })
  const sortLabel = sort === 'recent' ? 'Recent' : sort === 'title' ? 'Name' : 'Rating'
  const goHome = () => (navigation as unknown as { navigate: (name: string) => void }).navigate('Home')

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader
        title="Libraries"
        onBack={goHome}
        right={(
          <View
            layout={{ height: 38, flexDirection: 'row', alignItems: 'center', borderWidth: 1 }}
            style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
          >
            <Pressable
              onPress={() => setSort(sort === 'recent' ? 'title' : sort === 'title' ? 'rating' : 'recent')}
              layout={{ height: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 10 }}
            >
              <Icon source={arrowUpDownIcon} size={14} color={colors.ink} />
              <Text weight="medium" fontSize={12.5} color={colors.ink}>{sortLabel}</Text>
            </Pressable>
            <View layout={{ width: 1, height: 18 }} style={{ background: colors.line }} />
            <Pressable
              onPress={() => setUnwatchedOnly((value) => !value)}
              layout={{ height: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 12 }}
            >
              <Icon source={slidersIcon} size={15} color={colors.ink} />
              {unwatchedOnly ? (
                <View
                  layout={{ height: 18, minWidth: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}
                  style={{ background: colors.ink, cornerRadius: 999 }}
                >
                  <Text weight="bold" fontSize={11} color={colors.canvas}>1</Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        )}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: insets.bottom + 24, gap: 12 }}>
          <View layout={{ paddingHorizontal: 20, paddingBottom: 12 }}>
            <View
              layout={{ height: 46, flexDirection: 'row', padding: 3, gap: 2, borderWidth: 1 }}
              style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
            >
              {tabOptions.map((option) => {
                const active = tab === option.value
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setTab(option.value)}
                    layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}
                    style={{ background: active ? colors.ink : undefined, cornerRadius: 999 }}
                  >
                    <Text
                      weight={active ? 'bold' : 'medium'}
                      fontSize={13}
                      color={active ? colors.canvas : colors.muted}
                      numberOfLines={1}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </View>

          {tab === 'collections' ? (
            <View layout={{ paddingHorizontal: 20, gap: 14 }}>
              {collections.map((collection) => {
                const titles = collection.titleIds
                  .map((id) => allTitles.find((title) => title.id === id))
                  .filter((title): title is Title => Boolean(title))
                const first = titles[0]
                if (!first) return null
                const cover = titles[Math.abs(collection.id.charCodeAt(0)) % titles.length] ?? first
                return (
                  <Pressable
                    key={collection.id}
                    onPress={() => navigation.navigate('Collection', { id: collection.id })}
                    layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12 }}
                    style={{ background: colors.surface, cornerRadius: 18 }}
                  >
                    <Poster title={cover} width={74} height={100} radius={8} />
                    <View layout={{ flex: 1, gap: 4 }}>
                      <Text weight="bold" fontSize={16} color={colors.ink}>{collection.name}</Text>
                      <Text weight="regular" fontSize={12} lineHeight={17} color={colors.muted} numberOfLines={2}>
                        {collection.overview}
                      </Text>
                      <Text weight="medium" fontSize={11} color={colors.muted}>{`${titles.length} titles`}</Text>
                    </View>
                  </Pressable>
                )
              })}
            </View>
          ) : (
            <View
              layout={{
                paddingHorizontal: 20,
                paddingTop: 4,
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                rowGap: 12,
              }}
            >
              {visible.map((title) => (
                <GridCard
                  key={title.id}
                  title={title}
                  progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                  onPress={() => open(title)}
                />
              ))}
            </View>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
