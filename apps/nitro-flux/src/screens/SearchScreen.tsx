import { ScrollView, ScrollViewContent, TextInput, View, useKeyboardInset, useSafeAreaInsets, type TextInputRef } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useRef, useState } from 'react'
import searchIcon from '../assets/icons/search.svg'
import { Chip } from '../components/Buttons'
import { CatalogRow } from '../components/CatalogRow'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { TabHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { catalog, genreList, searchTitles, trendingSearches, type Title } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function SearchScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const { recentSearches, rememberSearch, isHidden, progressFor } = useApp()
  const [query, setQuery] = useState('')
  const inputRef = useRef<TextInputRef>(null)
  const choose = (value: string) => {
    inputRef.current?.setText(value)
    setQuery(value)
  }

  const results = useMemo(() => searchTitles(query).filter((title) => !isHidden(title.id)), [query, isHidden])
  const trending = useMemo(() => [...catalog].sort((a, b) => b.rating - a.rating).slice(0, 12).map((title) => ({ title })), [])
  const open = (title: Title) => {
    rememberSearch(query || title.name)
    navigation.navigate('Title', { id: title.id })
  }
  const searching = query.trim().length > 0

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Search" subtitle="Find something worth staying up for." />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: insets.bottom + keyboardInset + 28, gap: 18 }}>
          <View layout={{ paddingHorizontal: 20 }}>
            <View
              layout={{ height: 50, justifyContent: 'center', paddingLeft: 44, paddingRight: 14 }}
              style={{ background: '#E9E9E9', cornerRadius: 14 }}
            >
              <TextInput
                ref={inputRef}
                placeholder="Movies, shows, people"
                onTextChanged={(change) => setQuery(change.text)}
                layout={{ height: 50, flex: 1 }}
              />
              <View layout={{ position: 'absolute', left: 14, top: 15 }}>
                <Icon source={searchIcon} size={20} color="#555555" />
              </View>
            </View>
          </View>

          {searching ? (
            <>
              <View layout={{ paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text weight="bold" fontSize={18} color={colors.ink}>
                  {`${results.length} ${results.length === 1 ? 'result' : 'results'}`}
                </Text>
                <Text weight="medium" fontSize={12} color={colors.muted}>{`for “${query.trim()}”`}</Text>
              </View>
              {results.length ? (
                <View layout={{ paddingHorizontal: 20, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
                  {results.map((title) => (
                    <GridCard
                      key={title.id}
                      title={title}
                      progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                      onPress={() => open(title)}
                    />
                  ))}
                </View>
              ) : (
                <View layout={{ height: 280 }}>
                  <EmptyState
                    icon={searchIcon}
                    title="No matches"
                    message="Try a title, a genre or someone in the cast. Search is local and instant."
                  />
                </View>
              )}
            </>
          ) : (
            <>
              <View layout={{ paddingHorizontal: 20, gap: 10 }}>
                <Text weight="bold" fontSize={18} color={colors.ink}>Recent searches</Text>
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(recentSearches.length ? recentSearches : trendingSearches).map((entry) => (
                    <Chip key={entry} label={entry} onPress={() => { rememberSearch(entry); choose(entry) }} />
                  ))}
                </View>
              </View>

              <View layout={{ paddingHorizontal: 20, gap: 10 }}>
                <Text weight="bold" fontSize={18} color={colors.ink}>Browse genres</Text>
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {genreList.slice(0, 12).map((genre) => (
                    <Chip key={genre} label={genre} onPress={() => choose(genre)} />
                  ))}
                </View>
              </View>

              <CatalogRow title="Trending now" items={trending} onOpen={open} />
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
