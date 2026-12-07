import { useQuery } from '@tanstack/react-query'
import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useCallback, useMemo, useState } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { warmTitleArt } from '@/components/MediaCard'
import { PosterGridList, type PosterGridItem } from '@/components/PosterGridList'
import { PullToRefresh } from '@/components/PullToRefresh'
import { LibraryGridSkeleton } from '@/components/Skeleton'
import { PageHeader } from '@/components/Screen'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { getTitle, registerOnlineTitle, type Title } from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { cachedOnlineHome, fetchOnlineHome, getMetadataPreferences } from '@/online'
import { queryClient, queryKeys } from '@/query'
import { useApp } from '@/state'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

export function OnlineListScreen({ route }: { route: { params: { key: string } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { online, progressFor, isHidden, isFamilyAllowed } = useApp()
  const { language, region } = getMetadataPreferences()
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)

  const homeQuery = useQuery({
    queryKey: queryKeys.onlineHome(language, region),
    queryFn: ({ signal }) => fetchOnlineHome(language, region, signal),
    enabled: online,
    initialData: () => cachedOnlineHome(language, region) ?? undefined,
    initialDataUpdatedAt: 0,
    retry: false,
    staleTime: 5 * 60_000,
  })

  const row = homeQuery.data?.rows.find((entry) => entry.key === route.params.key)
  const title = row?.title ?? (homeQuery.isPending ? '' : 'Online titles')
  const items = useMemo(
    () => (row?.items ?? []).filter((item) => !isHidden(item.id) && isFamilyAllowed(item)),
    [row?.items, isHidden, isFamilyAllowed],
  )
  const loaded = Boolean(row) || !online || !homeQuery.isFetching

  const gridItems = useMemo<PosterGridItem[]>(() => items.map((item) => {
    const entry = progressFor(item.id)
    return {
      title: item,
      progress: entry && entry.duration > 0 ? entry.position / entry.duration : undefined,
      online: item.source === 'online',
    }
  }), [items, progressFor])

  const handleRefresh = useCallback(async () => {
    if (!online) return
    const fresh = await fetchOnlineHome(language, region, undefined, true)
    queryClient.setQueryData(queryKeys.onlineHome(language, region), fresh)
  }, [language, online, region])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={title || 'Online titles'} onBack={() => navigation.goBack()} />
      {gridItems.length ? (
        <PosterGridList
          items={gridItems}
          topPadding={8}
          bottomPadding={insets.bottom + 28}
          onRefresh={handleRefresh}
          refreshIndicatorTop={8}
          onPress={(item) => {
            if (!getTitle(item.id)) registerOnlineTitle(item)
            warmTitleArt(item)
            navigation.push('Title', { id: item.id })
          }}
          onLongPress={(item) => setContextTarget({ title: item })}
        />
      ) : loaded ? (
        <PullToRefresh onRefresh={handleRefresh} enabled={!contextTarget} indicatorTop={8}>
          <EmptyState title="Nothing here yet" message="Online titles will show up here when the catalog is available." />
        </PullToRefresh>
      ) : (
        <View layout={{ flex: 1 }}>
          <LibraryGridSkeleton count={6} />
        </View>
      )}
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
    </View>
  )
}
