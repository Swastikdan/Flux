import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useState } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { PosterGridList, type PosterGridItem } from '@/components/PosterGridList'
import { LibraryGridSkeleton } from '@/components/Skeleton'
import { PageHeader } from '@/components/Screen'
import type { Title } from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { cachedOnlineHome, fetchOnlineHome } from '@/online'
import { useApp } from '@/state'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

export function OnlineListScreen({ route }: { route: { params: { key: string } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { progressFor } = useApp()
  const initialRow = cachedOnlineHome()?.rows.find((entry) => entry.key === route.params.key)
  const [title, setTitle] = useState(initialRow?.title ?? '')
  const [items, setItems] = useState<Title[]>(initialRow?.items ?? [])
  const [loaded, setLoaded] = useState(Boolean(initialRow))

  useEffect(() => {
    let live = true
    void fetchOnlineHome((partial) => {
      if (!live) return
      const row = partial.rows.find((entry) => entry.key === route.params.key)
      if (row) {
        setTitle(row.title)
        setItems(row.items)
        setLoaded(true)
      }
    })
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

  const gridItems = useMemo<PosterGridItem[]>(() => items.map((item) => {
    const entry = progressFor(item.id)
    return {
      title: item,
      progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
      online: item.source === 'online',
    }
  }), [items, progressFor])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={title || 'Online titles'} onBack={() => navigation.goBack()} />
      {gridItems.length ? (
        <PosterGridList
          items={gridItems}
          topPadding={8}
          bottomPadding={insets.bottom + 28}
          onPress={(item) => navigation.push('Title', { id: item.id })}
        />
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
