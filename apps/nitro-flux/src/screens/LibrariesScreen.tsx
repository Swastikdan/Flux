import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import arrowUpDownIcon from '../assets/icons/arrow-up-down.svg'
import calendarIcon from '../assets/icons/calendar.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import collectionsIcon from '../assets/icons/collections.svg'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import plusIcon from '../assets/icons/plus.svg'
import slidersIcon from '../assets/icons/sliders.svg'
import { BottomSheet, SheetRow } from '../components/BottomSheet'
import { PrimaryButton } from '../components/Buttons'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import {
  collections,
  collectionTitles,
  genreList,
  getTitle,
  movies,
  shows,
  allTitles,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useTabSwitcher } from '../tab-context'
import { useColors } from '../theme'

type LibraryTab = 'all' | 'movies' | 'shows' | 'collections'
type SortMode = 'recent' | 'name' | 'year' | 'rating'

type Stack = StackNavigationProp<RootStackParamList>

const tabOptions: { value: LibraryTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movies', label: 'Movies' },
  { value: 'shows', label: 'TV Shows' },
  { value: 'collections', label: 'Collections' },
]

const sortOptions: { value: SortMode; label: string; short: string }[] = [
  { value: 'recent', label: 'Recently added', short: 'Recent' },
  { value: 'name', label: 'Name', short: 'Name' },
  { value: 'year', label: 'Year', short: 'Year' },
  { value: 'rating', label: 'Rating', short: 'Rating' },
]

export function LibrariesScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { showTab } = useTabSwitcher()
  const { preferences, isHidden, isFamilyAllowed, progressFor, customCollections, createCollection, localTitles, serverTitles } = useApp()
  const onlineEnabled = preferences.mode !== 'local' &&
    (preferences.mode === 'online' || preferences.source === 'all' || preferences.source === 'online')
  const [tab, setTab] = useState<LibraryTab>('all')
  const [sort, setSort] = useState<SortMode>('recent')
  const [unwatchedOnly, setUnwatchedOnly] = useState(false)
  const [genre, setGenre] = useState<string | undefined>()
  const [maxRuntime, setMaxRuntime] = useState<number | undefined>()
  const [sheet, setSheet] = useState<'sort' | 'filter' | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [collectionName, setCollectionName] = useState('')

  const serverEnabled = preferences.mode !== 'online' && preferences.source !== 'online'
  const serverItems = serverEnabled ? serverTitles : []
  const serverMovies = serverItems.filter((title) => title.kind === 'movie')
  const serverShows = serverItems.filter((title) => title.kind === 'series')

  const visible = useMemo(() => {
    const base = tab === 'movies'
      ? [...movies, ...localTitles, ...serverMovies]
      : tab === 'shows'
        ? [...shows, ...serverShows]
        : [...allTitles, ...localTitles, ...serverItems]
    const filtered = base
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .filter((title) => !genre || title.genres.includes(genre))
      .filter((title) => tab === 'shows' || !maxRuntime || title.runtime <= maxRuntime)
      .filter((title) => {
        if (!unwatchedOnly) return true
        const entry = progressFor(title.id)
        return !entry || entry.position / entry.duration < 0.95
      })
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'year') return b.year - a.year
      if (sort === 'rating') return b.rating - a.rating
      return b.addedAt - a.addedAt
    })
  }, [tab, sort, unwatchedOnly, genre, maxRuntime, isHidden, isFamilyAllowed, progressFor, localTitles, serverItems])

  const open = (title: Title) => navigation.navigate('Title', { id: title.id })
  const sortLabel = sortOptions.find((option) => option.value === sort)?.short ?? 'Recent'
  const filterCount = [genre, maxRuntime, unwatchedOnly].filter(Boolean).length
  const goHome = () => showTab('home')
  const custom = customCollections.map((entry) => ({
    id: entry.id,
    name: entry.name,
    titleIds: entry.titleIds,
    cover: entry.titleIds.map(getTitle).find((title): title is Title => Boolean(title)),
  }))
  const create = () => {
    const name = collectionName.trim()
    if (!name) return
    const id = createCollection(name)
    setCollectionName('')
    setCreateOpen(false)
    navigation.navigate('CustomCollection', { id })
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title="Libraries"
        onBack={goHome}
        right={(
          <View layout={{ height: 38, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onlineEnabled ? (
              <Pressable
                onPress={() => navigation.navigate('Calendar')}
                layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 1 }}
                style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
              >
                <Icon source={calendarIcon} size={17} color={colors.ink} />
              </Pressable>
            ) : null}
            {tab !== 'collections' ? (
              <View
                layout={{ height: 38, flexDirection: 'row', alignItems: 'center', borderWidth: 1 }}
                style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 999 }}
              >
                <Pressable
                  onPress={() => setSheet('sort')}
                  layout={{ height: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 10 }}
                >
                  <Icon source={arrowUpDownIcon} size={14} color={colors.ink} />
                  <Text weight="medium" fontSize={12.5} color={colors.ink}>{sortLabel}</Text>
                </Pressable>
                <View layout={{ width: 1, height: 18 }} style={{ background: colors.line }} />
                <Pressable
                  onPress={() => setSheet('filter')}
                  layout={{ height: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 12 }}
                >
                  <Icon source={slidersIcon} size={15} color={colors.ink} />
                  {filterCount ? (
                    <View
                      layout={{ height: 18, minWidth: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}
                      style={{ background: colors.ink, cornerRadius: 999 }}
                    >
                      <Text weight="bold" fontSize={11} color={colors.canvas}>{String(filterCount)}</Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>
            ) : null}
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
                    layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}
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
            <View layout={{ paddingHorizontal: 20, gap: 10 }}>
              {collections.map((collection) => {
                const titles = collectionTitles(collection.id)
                const cover = titles[0]
                return (
                  <Pressable
                    key={collection.id}
                    onPress={() => navigation.navigate('Collection', { id: collection.id })}
                    layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
                    style={{ background: colors.surface, cornerRadius: 18 }}
                  >
                    {cover ? (
                      <Poster title={cover} width={44} height={64} radius={8} />
                    ) : (
                      <View layout={{ width: 44, height: 64, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 8 }}>
                        <Icon source={collectionsIcon} size={20} color={colors.muted} />
                      </View>
                    )}
                    <View layout={{ flex: 1, gap: 2 }}>
                      <Text weight="bold" fontSize={15} color={colors.ink} numberOfLines={1}>{collection.name}</Text>
                      <Text weight="regular" fontSize={12} color={colors.muted}>
                        {titles.length === 1 ? '1 movie · Automatic' : `${titles.length} movies · Automatic`}
                      </Text>
                    </View>
                    <Icon source={chevronRight} size={18} color={colors.muted} />
                  </Pressable>
                )
              })}
              {custom.map((entry) => (
                <Pressable
                  key={entry.id}
                  onPress={() => navigation.navigate('CustomCollection', { id: entry.id })}
                  layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
                  style={{ background: colors.surface, cornerRadius: 18 }}
                >
                  {entry.cover ? (
                    <Poster title={entry.cover} width={44} height={64} radius={8} />
                  ) : (
                    <View layout={{ width: 44, height: 64, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 8 }}>
                      <Icon source={folderIcon} size={20} color={colors.muted} />
                    </View>
                  )}
                  <View layout={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" fontSize={15} color={colors.ink} numberOfLines={1}>{entry.name}</Text>
                    <Text weight="regular" fontSize={12} color={colors.muted}>
                      {entry.titleIds.length === 1 ? '1 title · Custom' : `${entry.titleIds.length} titles · Custom`}
                    </Text>
                  </View>
                  <Icon source={chevronRight} size={18} color={colors.muted} />
                </Pressable>
              ))}
              <Pressable
                onPress={() => setCreateOpen(true)}
                layout={{ marginTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, borderWidth: 1 }}
                style={{ borderColor: colors.line, cornerRadius: 18 }}
              >
                <Icon source={plusIcon} size={16} color={colors.ink} />
                <Text weight="medium" fontSize={14} color={colors.ink}>New collection</Text>
              </Pressable>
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
              {!visible.length ? (
                <View layout={{ width: '100%', height: 390 }}>
                  <EmptyState
                    icon={filmIcon}
                    title={filterCount ? 'No titles match this filter' : 'Your library is empty'}
                    message={filterCount
                      ? 'Clear the filters to see every title again.'
                      : 'Add a media folder and Flux will bring your movies and shows together here.'}
                    action={{ label: filterCount ? 'Clear filters' : 'Add media folder', onPress: () => {
                      if (filterCount) {
                        setGenre(undefined)
                        setMaxRuntime(undefined)
                        setUnwatchedOnly(false)
                      } else {
                        navigation.navigate('SettingsPage', { page: 'folders' })
                      }
                    } }}
                  />
                </View>
              ) : null}
            </View>
          )}
        </ScrollViewContent>
      </ScrollView>

      <BottomSheet open={sheet === 'sort'} title="Sort by" onClose={() => setSheet(null)}>
        {sortOptions.map((option) => (
          <SheetRow
            key={option.value}
            label={option.label}
            role="radio"
            active={sort === option.value}
            onPress={() => {
              setSort(option.value)
              setSheet(null)
            }}
          />
        ))}
      </BottomSheet>

      <BottomSheet open={sheet === 'filter'} title="Filter" onClose={() => setSheet(null)}>
        <SheetRow label="Genre" value={genre ?? 'Any'} onPress={() => setGenre(genre ? undefined : 'Drama')} />
        {tab !== 'shows' ? (
          <SheetRow
            label="Movie runtime"
            value={maxRuntime ? `Up to ${maxRuntime} min` : 'Any'}
            onPress={() => setMaxRuntime(maxRuntime === 90 ? 120 : maxRuntime === 120 ? 150 : maxRuntime === 150 ? undefined : 90)}
          />
        ) : null}
        <SheetRow label="Unwatched only" role="switch" active={unwatchedOnly} onPress={() => setUnwatchedOnly((value) => !value)} />
        {filterCount ? (
          <View layout={{ paddingTop: 8 }}>
            <PrimaryButton
              label="Clear filters"
              onPress={() => {
                setGenre(undefined)
                setMaxRuntime(undefined)
                setUnwatchedOnly(false)
                setSheet(null)
              }}
            />
          </View>
        ) : (
          <View layout={{ paddingHorizontal: 14, paddingVertical: 12 }}>
            <Text weight="regular" fontSize={12} color={colors.muted}>
              Genres: {genreList.slice(0, 8).join(', ')}
            </Text>
          </View>
        )}
      </BottomSheet>

      <BottomSheet open={createOpen} title="New collection" onClose={() => setCreateOpen(false)}>
        <View layout={{ paddingHorizontal: 14, paddingBottom: 10 }}>
          <View layout={{ minHeight: 52, justifyContent: 'center', paddingHorizontal: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
            <TextInput
              placeholder="Collection name"
              defaultValue={collectionName}
              onTextChanged={(change) => setCollectionName(change.text)}
              layout={{ minHeight: 52 }}
            />
          </View>
        </View>
        <View layout={{ paddingHorizontal: 14, paddingBottom: 8 }}>
          <PrimaryButton label="Create" onPress={create} disabled={!collectionName.trim()} />
        </View>
      </BottomSheet>
    </View>
  )
}
