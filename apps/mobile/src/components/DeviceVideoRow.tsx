import { type StackNavigationProp, useNavigation } from 'nitro-ui-navigation'
import { List, ListDataSource, type ListRenderers, View } from 'nitro-ui-renderer'
import { useEffect, useState } from 'react'
import play from '@/assets/icons/play.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import type { DeviceFile } from '@/device-library'
import { directPlayerParams } from '@/direct-video'
import { metrics, railPadding } from '@/layout-metrics'
import type { RootStackParamList } from '@/navigation'
import { useColors } from '@/theme'

type Cells = { video: DeviceFile }
function Video({ file }: { file: DeviceFile }) {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const colors = useColors()
  const seconds = Math.floor(file.durationMs / 1000)
  return (
    <View layout={{ width: 184, paddingRight: 10 }}>
      <Pressable
        layout={{ height: 108, padding: 12, justifyContent: 'space-between' }}
        style={{ background: colors.surface, cornerRadius: 14 }}
        onPress={() => navigation.push('Player', directPlayerParams(file.uri, file.name))}
      >
        <View
          layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Icon source={play} color={colors.ink} size={20} />
          {seconds > 0 ? (
            <Text fontSize={12} color={colors.muted}>
              {`${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`}
            </Text>
          ) : null}
        </View>
        <Text numberOfLines={2} weight="medium" fontSize={14}>
          {file.name}
        </Text>
      </Pressable>
    </View>
  )
}
const renderers: ListRenderers<Cells> = { video: ({ item }) => <Video file={item.data} /> }
export function DeviceVideoRow({ videos }: { videos: DeviceFile[] }) {
  const [source] = useState(
    () => new ListDataSource<Cells>({ isContentEqualByType: { video: (a, b) => a === b } }),
  )
  useEffect(() => {
    source.replaceData(
      [...videos]
        .sort((a, b) => b.modifiedAt - a.modifiedAt)
        .map((data) => ({ type: 'video' as const, key: data.uri, data })),
    )
  }, [videos, source])
  useEffect(() => () => source.release(), [source])
  return (
    <View layout={{ gap: 12, marginBottom: 20 }}>
      <Text layout={{ marginLeft: metrics.gutter }} weight="bold" fontSize={16}>
        Local videos
      </Text>
      <List
        horizontal
        layout={{ height: 108, flex: 0 }}
        estimatedItemSize={184}
        dataSource={source}
        renderers={renderers}
        contentPadding={railPadding}
        showsHorizontalScrollIndicator={false}
      />
    </View>
  )
}
