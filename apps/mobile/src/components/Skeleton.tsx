import { metrics } from '@/layout-metrics'
import { View } from 'nitro-ui-renderer'
import { useHeroLayout } from '@/responsive'
import { GRID_GAP, GRID_PADDING, useGridCardWidth } from '@/components/MediaCard'
import { ShimmerBlock as SkeletonBlock } from '@/components/Shimmer'
import { useColors } from '@/theme'

export { SkeletonBlock }

/** Shape of the Home shelves while the catalog is still arriving. */
export function HomeSkeleton({ top, heroOnly = false }: { top: number; heroOnly?: boolean }) {
  const { heroHeight } = useHeroLayout()
  const cardWidth = useGridCardWidth()
  return (
    <View layout={{ gap: 24, paddingBottom: heroOnly ? 0 : 28 }}>
      <View
        layout={{
          height: top + heroHeight,
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: 14,
          paddingBottom: 18,
        }}
      >
        <SkeletonBlock width="62%" height={42} />
        <SkeletonBlock width={132} height={14} />
        <SkeletonBlock width={162} height={52} radius={999} />
        <SkeletonBlock width="74%" height={14} />
        <SkeletonBlock width={70} height={8} radius={4} />
      </View>
      {!heroOnly &&
        [0, 1, 2].map((row) => (
          <View key={row} layout={{ gap: 10 }}>
            <View layout={{ paddingHorizontal: GRID_PADDING }}>
              <SkeletonBlock width={144} height={18} radius={5} />
            </View>
            <View layout={{ flexDirection: 'row', paddingLeft: GRID_PADDING, gap: GRID_GAP }}>
              {[0, 1, 2, 3].map((index) => (
                <SkeletonBlock key={index} width={cardWidth} aspectRatio={2 / 3} />
              ))}
            </View>
          </View>
        ))}
    </View>
  )
}

export function SearchRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <View layout={{ gap: 2, paddingTop: 4 }}>
      <View layout={{ paddingHorizontal: metrics.gutter }}>
        <SkeletonBlock width={156} height={22} radius={5} />
      </View>
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          layout={{
            flexDirection: 'row',
            gap: 12,
            paddingHorizontal: metrics.gutter,
            paddingVertical: 6,
          }}
        >
          <SkeletonBlock width={64} aspectRatio={2 / 3} radius={10} />
          <View layout={{ flex: 1, gap: 5, paddingTop: 2 }}>
            <SkeletonBlock width="68%" height={15} radius={4} />
            <SkeletonBlock width="38%" height={11} radius={3} />
            <View layout={{ gap: 4, paddingTop: 2 }}>
              <SkeletonBlock height={11} radius={3} />
              <SkeletonBlock width="90%" height={11} radius={3} />
              <SkeletonBlock width="58%" height={11} radius={3} />
            </View>
          </View>
        </View>
      ))}
    </View>
  )
}

export function IdentifyRowsSkeleton({ rows = 3 }: { rows?: number }) {
  const colors = useColors()
  return (
    <View layout={{ gap: 10 }}>
      <View layout={{ marginTop: 14, marginLeft: 2, height: 18, justifyContent: 'center' }}>
        <SkeletonBlock width={164} height={13} radius={4} />
      </View>
      <View
        layout={{ overflow: 'hidden', gap: metrics.groupGap }}
        style={{ cornerRadius: metrics.groupRadius }}
      >
        {Array.from({ length: rows }, (_, index) => (
          <View
            key={index}
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 }}
            style={{ background: colors.surface, cornerRadius: metrics.rowRadius }}
          >
            <SkeletonBlock width={58} height={87} radius={8} />
            <View layout={{ flex: 1, gap: 4 }}>
              <View layout={{ height: 18, justifyContent: 'center' }}>
                <SkeletonBlock width="64%" height={15} radius={4} />
              </View>
              <View layout={{ height: 15, justifyContent: 'center' }}>
                <SkeletonBlock width="38%" height={12} radius={3} />
              </View>
              <View layout={{ gap: 5, paddingTop: 1 }}>
                <SkeletonBlock height={12} radius={3} />
                <SkeletonBlock width="92%" height={12} radius={3} />
                <SkeletonBlock width="58%" height={12} radius={3} />
              </View>
            </View>
          </View>
        ))}
      </View>
    </View>
  )
}

export function LibraryGridSkeleton({ count = 6 }: { count?: number }) {
  const cardWidth = useGridCardWidth()
  return (
    <View
      layout={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        paddingHorizontal: GRID_PADDING,
        columnGap: GRID_GAP,
        rowGap: 14,
      }}
    >
      {Array.from({ length: count }, (_, index) => (
        <View key={index} layout={{ width: cardWidth, gap: 6 }}>
          <SkeletonBlock aspectRatio={2 / 3} />
          <SkeletonBlock width="78%" height={12} radius={3} />
          <SkeletonBlock width="40%" height={10} radius={3} />
        </View>
      ))}
    </View>
  )
}
