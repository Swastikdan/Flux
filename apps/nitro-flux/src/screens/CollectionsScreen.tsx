import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo } from 'react'
import collectionsIcon from '../assets/icons/collections.svg'
import { EmptyState } from '../components/EmptyState'
import { GridCard } from '../components/MediaCard'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import {
  getTitle,
  type Collection,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { ArtworkImage } from '../components/ArtworkImage'
import { posterUrl } from '../remote-image'
import { useApp } from '../state'
import { gradient, rgba, useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

function CollectionCover({ collection }: { collection: Pick<Collection, 'id' | 'name' | 'titleIds'> }) {
  const titles = collection.titleIds.map(getTitle).filter((title) => title != null)
  const cover = titles[0]
  if (!cover) return null
  return (
    <View layout={{ width: '100%', aspectRatio: 1.4, overflow: 'hidden' }} style={{ cornerRadius: 16, background: '#1A1A1A' }}>
      <ArtworkImage url={posterUrl(cover.posterPath, 'w500')} preview={posterUrl(cover.posterPath, 'w92')} />
      <View layout={fill} style={{ background: gradient([rgba('#000000', 0.05), rgba('#000000', 0.78)]) }} />
      <View layout={{ ...fill, justifyContent: 'flex-end', padding: 12, gap: 2 }}>
        <Text weight="bold" fontSize={15} lineHeight={19} numberOfLines={2} color="#FFFFFF">{collection.name}</Text>
        <Text weight="medium" fontSize={11} color="rgba(255,255,255,0.7)">{`${titles.length} titles`}</Text>
      </View>
    </View>
  )
}

export function CollectionsScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { customCollections } = useApp()
  const sorted = useMemo(() => [...customCollections].sort((a, b) => a.name.localeCompare(b.name)), [customCollections])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Collections" subtitle={`${sorted.length} collections from your library`} onBack={() => navigation.goBack()} />
      {sorted.length ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 28, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14 }}>
            {sorted.map((collection) => (
              <Pressable
                key={collection.id}
                onPress={() => navigation.push('Collection', { id: collection.id })}
                layout={{ width: '48.5%' }}
                pressScale={0.97}
              >
                <CollectionCover collection={collection} />
              </Pressable>
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <EmptyState icon={collectionsIcon} title="No collections yet" message="Create a collection from Libraries." />
      )}
    </View>
  )
}

export function CollectionScreen({ route }: { route: { params: { id: string } } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { progressFor, customCollections } = useApp()
  const collection = customCollections.find((entry) => entry.id === route.params.id)
  const titles = collection?.titleIds.map(getTitle).filter((title) => title != null) ?? []

  if (!collection) {
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
        <PageHeader title="Collection" onBack={() => navigation.goBack()} />
        <EmptyState icon={collectionsIcon} title="Collection not found" message="This collection is no longer part of your library." />
      </View>
    )
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={collection.name} subtitle={''} onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 18 }}>
          {titles[0] ? <Poster title={titles[0]} height={196} radius={16} overlay /> : null}
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
            {titles.map((title) => (
              <GridCard
                key={title.id}
                title={title}
                progress={progressFor(title.id) ? progressFor(title.id)!.position / progressFor(title.id)!.duration : undefined}
                onPress={() => navigation.push('Title', { id: title.id })}
              />
            ))}
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
