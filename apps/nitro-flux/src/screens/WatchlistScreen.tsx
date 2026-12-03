import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import listVideoIcon from '../assets/icons/list-video.svg'
import { EmptyState } from '../components/EmptyState'
import { GridCard } from '../components/MediaCard'
import { PageHeader } from '../components/Screen'
import { getTitle, type Title } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function WatchlistScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { watchlist, progressFor } = useApp()
  const items = watchlist.map(getTitle).filter((title): title is Title => Boolean(title))

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Watchlist" subtitle={`${items.length} saved ${items.length === 1 ? 'title' : 'titles'}`} onBack={() => navigation.goBack()} />
      {items.length ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
            {items.map((title) => (
              <GridCard
                key={title.id}
                title={title}
                progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                onPress={() => navigation.push('Title', { id: title.id })}
              />
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <EmptyState
          icon={listVideoIcon}
          title="Your watchlist is empty"
          message="Open any movie or show and tap the bookmark to keep it here."
        />
      )}
    </View>
  )
}
