import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import calendarIcon from '../assets/icons/calendar.svg'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import listVideoIcon from '../assets/icons/list-video.svg'
import slidersIcon from '../assets/icons/sliders.svg'
import { CircleButton, Chip, SegmentedControl } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { TabHeader } from '../components/Screen'
import { Text } from '../components/Text'
import {
  allTitles,
  collections,
  movies,
  shows,
  type Title,
} from '../data/catalog'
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
    const filtered = base.filter((title) => !isHidden(title.id) && isFamilyAllowed(title)).filter((title) => {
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
  const sortLabel = sort === 'recent' ? 'Recently added' : sort === 'title' ? 'Title A–Z' : 'Top rated'

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader
        title="Libraries"
        subtitle={`${allTitles.length} titles · ${collections.length} collections`}
        right={(
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            <CircleButton icon={calendarIcon} onPress={() => navigation.navigate('Calendar')} size={42} iconSize={19} />
            <CircleButton icon={listVideoIcon} onPress={() => navigation.navigate('Watchlist')} size={42} iconSize={19} />
          </View>
        )}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: insets.bottom + 28, gap: 14 }}>
          <View layout={{ paddingHorizontal: 20 }}>
            <Pressable
              onPress={() => navigation.navigate('Storage')}
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 }}
              style={{ background: colors.surface, cornerRadius: 18 }}
            >
              <View layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.hover, cornerRadius: 999 }}>
                <Icon source={hardDriveIcon} size={21} color={colors.ink} />
              </View>
              <View layout={{ flex: 1, gap: 5 }}>
                <Text weight="bold" fontSize={18} color={colors.ink}>3.9 TB of 6 TB used</Text>
                <View layout={{ height: 5, overflow: 'hidden' }} style={{ background: colors.hover, cornerRadius: 999 }}>
                  <View layout={{ height: 5, width: '65%' }} style={{ background: colors.brand, cornerRadius: 999 }} />
                </View>
                <Text weight="regular" fontSize={12} color={colors.muted}>1,930 files across 4 media folders</Text>
              </View>
            </Pressable>
          </View>

          <View layout={{ paddingHorizontal: 20, gap: 10 }}>
            <SegmentedControl options={tabOptions} value={tab} onChange={setTab} />
            {tab !== 'collections' ? (
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Chip
                  label={sortLabel}
                  onPress={() => setSort(sort === 'recent' ? 'title' : sort === 'title' ? 'rating' : 'recent')}
                />
                <Chip
                  label={unwatchedOnly ? 'Unwatched' : 'All titles'}
                  selected={unwatchedOnly}
                  onPress={() => setUnwatchedOnly((value) => !value)}
                />
                <View layout={{ flex: 1 }} />
                <CircleButton
                  icon={slidersIcon}
                  onPress={() => setSort(sort === 'rating' ? 'recent' : 'rating')}
                  size={36}
                  iconSize={17}
                />
              </View>
            ) : null}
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
                    <Poster title={cover} width={74} height={100} radius={10} />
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
            <View layout={{ paddingHorizontal: 20, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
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
