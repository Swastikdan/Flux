import { View } from 'nitro-ui-renderer'
import { useColors } from '../theme'

export function SkeletonBlock({
  width,
  height,
  radius = 8,
}: {
  width?: number | `${number}%`
  height: number
  radius?: number
}) {
  const colors = useColors()
  return (
    <View
      layout={{ width: width ?? '100%', height }}
      style={{ background: colors.hover, cornerRadius: radius }}
    />
  )
}

export function SearchRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <View layout={{ gap: 14, paddingHorizontal: 20, paddingTop: 12 }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} layout={{ flexDirection: 'row', gap: 16 }}>
          <SkeletonBlock width={96} height={144} />
          <View layout={{ flex: 1, gap: 8, paddingTop: 4 }}>
            <SkeletonBlock width="72%" height={18} />
            <SkeletonBlock width="42%" height={12} />
            <SkeletonBlock height={12} />
            <SkeletonBlock width="88%" height={12} />
            <SkeletonBlock width="64%" height={12} />
          </View>
        </View>
      ))}
    </View>
  )
}

export function LibraryGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <View layout={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 8, rowGap: 14 }}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} layout={{ width: '48%', gap: 6 }}>
          <SkeletonBlock height={210} />
          <SkeletonBlock width="78%" height={12} />
          <SkeletonBlock width="40%" height={10} />
        </View>
      ))}
    </View>
  )
}
