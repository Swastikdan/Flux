import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useState } from 'react'
import { EmptyState } from '../components/EmptyState'
import { GridCard } from '../components/MediaCard'
import { LibraryGridSkeleton } from '../components/Skeleton'
import { PageHeader } from '../components/Screen'
import type { Title } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { fetchOnlineHome } from '../online'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function OnlineListScreen({ route }: { route: { params: { key: string } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { progressFor } = useApp()
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<Title[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let live = true
    void fetchOnlineHome()
      .then((home) => {
        if (!live) return
        const row = home.rows.find((entry) => entry.key === route.params.key)
        setTitle(row?.title ?? 'Online titles')
        setItems(row?.items ?? [])
      })
      .catch(() => {})
      .finally(() => { if (live) setLoaded(true) })
    return () => { live = false }
  }, [route.params.key])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={title || 'Online titles'} onBack={() => navigation.goBack()} />
      {items.length ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
            {items.map((item) => (
              <GridCard
                key={item.id}
                title={item}
                progress={progressFor(item.id) ? progressFor(item.id)!.position / progressFor(item.id)!.duration : undefined}
                online={item.source === 'online'}
                onPress={() => navigation.push('Title', { id: item.id })}
              />
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : loaded ? (
        <EmptyState title="Nothing here yet" message="Online titles will show up here when the catalog is available." />
      ) : (
        <View layout={{ flex: 1 }}>
          <LibraryGridSkeleton count={6} />
        </View>
      )}
    </View>
  )
}
