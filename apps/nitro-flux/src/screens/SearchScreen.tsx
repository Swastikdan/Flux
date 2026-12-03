import { ScrollView, ScrollViewContent, TextInput, View, useKeyboardInset, useSafeAreaInsets, type TextInputRef } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useRef, useState } from 'react'
import closeIcon from '../assets/icons/close.svg'
import searchIcon from '../assets/icons/search.svg'
import { CatalogRow, type RailItem } from '../components/CatalogRow'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { TabHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { catalog, episodeName, searchTitles, type Title } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

function SectionTitle({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text weight="bold" fontSize={18} lineHeight={24} color={colors.ink} layout={{ paddingHorizontal: 20 }}>
      {children}
    </Text>
  )
}

function SearchResultRow({ title, onPress }: { title: Title; onPress: () => void }) {
  const colors = useColors()
  const facts = [title.certification, String(title.year), `${title.runtime}min`].filter(Boolean).join(' • ')
  return (
    <Pressable onPress={onPress} layout={{ flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingVertical: 8 }} pressScale={0.98}>
      <Poster title={title} width={96} aspectRatio={2 / 3} />
      <View layout={{ flex: 1, gap: 4, paddingTop: 4 }}>
        <Text weight="bold" fontSize={15} lineHeight={20} numberOfLines={2} color={colors.ink}>
          {title.name}
        </Text>
        {!!facts && (
          <Text weight="medium" fontSize={12} numberOfLines={1} color={colors.ink}>
            {facts}
          </Text>
        )}
        {!!title.overview && (
          <Text weight="regular" fontSize={12} lineHeight={17} numberOfLines={3} color={colors.muted}>
            {title.overview}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

export function SearchScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const { rememberSearch, isHidden, progressFor, progress } = useApp()
  const [query, setQuery] = useState('')
  const inputRef = useRef<TextInputRef>(null)


  const results = useMemo(
    () => searchTitles(query).filter((title) => !isHidden(title.id)),
    [query, isHidden],
  )
  const visible = useMemo(() => catalog.filter((title) => !isHidden(title.id)), [isHidden])
  const trending = useMemo(
    () => [...visible].sort((a, b) => b.rating - a.rating).slice(0, 12).map((title) => ({ title })),
    [visible],
  )
  const continueItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = []
    for (const title of catalog) {
      const entry = progress[title.id]
      if (!entry || entry.position <= 0 || entry.position / entry.duration >= 0.95) continue
      const label = title.kind === 'series' && entry.season && entry.episode
        ? `S${entry.season} E${entry.episode} · ${episodeName(title, entry.season, entry.episode)}`
        : `Movie · ${title.year}`
      items.push({ title, label, progress: entry.position / entry.duration, action: 'play' })
    }
    return items
  }, [progress])

  const open = (title: Title) => {
    rememberSearch(query || title.name)
    navigation.navigate('Title', { id: title.id })
  }
  const play = (title: Title, season?: number, episode?: number) => {
    navigation.navigate('Player', { id: title.id, season, episode })
  }
  const searching = query.trim().length > 0
  const goHome = () => (navigation as unknown as { navigate: (name: string) => void }).navigate('Home')

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Search" onBack={goHome} />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        <ScrollViewContent
          layout={{
            paddingBottom: insets.bottom + keyboardInset + 32,
            gap: searching ? 6 : 22,
          }}
        >
          <View layout={{ paddingHorizontal: 20 }}>
            <View
              layout={{
                height: 52,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingLeft: 16,
                paddingRight: 12,
              }}
              style={{ background: '#E9E9E9', cornerRadius: 999 }}
            >
              <Icon source={searchIcon} size={18} color="#555555" />
              <TextInput
                ref={inputRef}
                placeholder="Movies, shows and episodes"
                onTextChanged={(change) => setQuery(change.text)}
                layout={{ height: 52, flex: 1 }}
              />
              {searching ? (
                <Pressable
                  onPress={() => {
                    inputRef.current?.setText('')
                    setQuery('')
                  }}
                  layout={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}
                  style={{ background: 'rgba(0,0,0,0.08)', cornerRadius: 999 }}
                >
                  <Icon source={closeIcon} size={15} color="#555555" />
                </Pressable>
              ) : null}
            </View>
          </View>

          {searching ? (
            results.length ? (
              <View layout={{ gap: 6, paddingTop: 4 }}>
                <Text weight="bold" fontSize={16} color={colors.ink} layout={{ paddingHorizontal: 20 }}>
                  Titles
                </Text>
                {results.map((title) => (
                  <SearchResultRow key={title.id} title={title} onPress={() => open(title)} />
                ))}
              </View>
            ) : (
              <View layout={{ height: 320 }}>
                <EmptyState
                  icon={searchIcon}
                  title="No results"
                  message={`Nothing matched “${query.trim()}”. Try a different title or episode.`}
                />
              </View>
            )
          ) : (
            <>
              {continueItems.length ? (
                <CatalogRow
                  title="Continue Watching"
                  items={continueItems}
                  variant="wide"
                  onOpen={open}
                  onPlay={play}
                />
              ) : null}

              <View layout={{ gap: 12 }}>
                <SectionTitle>Your library</SectionTitle>
                <View
                  layout={{
                    paddingHorizontal: 20,
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    rowGap: 12,
                  }}
                >
                  {visible.slice(0, 20).map((title) => (
                    <GridCard
                      key={title.id}
                      title={title}
                      progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                      onPress={() => open(title)}
                    />
                  ))}
                </View>
              </View>

              <View layout={{ gap: 12 }}>
                <SectionTitle>Trending today</SectionTitle>
                <View
                  layout={{
                    paddingHorizontal: 20,
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    rowGap: 12,
                  }}
                >
                  {trending.map((entry) => (
                    <GridCard key={entry.title.id} title={entry.title} onPress={() => open(entry.title)} />
                  ))}
                </View>
              </View>

            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
