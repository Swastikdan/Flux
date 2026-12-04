import { AnimationCurve, View, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, type ReactNode } from 'react'
import { useColors } from '../theme'

export function SkeletonBlock({
  width,
  height,
  aspectRatio,
  radius = 8,
}: {
  width?: number | `${number}%`
  height?: number
  aspectRatio?: number
  radius?: number
}) {
  const colors = useColors()
  return (
    <View
      layout={{ width: width ?? '100%', height, aspectRatio }}
      style={{ background: colors.hover, cornerRadius: radius }}
    />
  )
}

/** One native opacity pulse for the whole skeleton, not one timer per block. */
export function SkeletonPulse({ children }: { children: ReactNode }) {
  const view = useRef<ViewRef>(null)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const step = (target: number, next: number) => {
      if (!active) return
      const node = view.current
      if (!node) return
      node.animate(0.68, AnimationCurve.EaseInOut, () => {
        node.opacity = target
      }).startAnimation()
      timer = setTimeout(() => step(next, target), 700)
    }
    step(0.55, 1)
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [])
  return <View ref={view}>{children}</View>
}

export function SearchRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <SkeletonPulse>
      <View layout={{ gap: 2, paddingTop: 4 }}>
      <View layout={{ paddingHorizontal: 20 }}>
        <SkeletonBlock width={156} height={22} radius={5} />
      </View>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} layout={{ flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingVertical: 8 }}>
          <SkeletonBlock width={96} aspectRatio={2 / 3} />
          <View layout={{ flex: 1, gap: 7, paddingTop: 4 }}>
            <SkeletonBlock width="68%" height={17} radius={4} />
            <SkeletonBlock width="38%" height={12} radius={3} />
            <View layout={{ gap: 5, paddingTop: 2 }}>
              <SkeletonBlock height={12} radius={3} />
              <SkeletonBlock width="90%" height={12} radius={3} />
              <SkeletonBlock width="58%" height={12} radius={3} />
            </View>
          </View>
        </View>
      ))}
      </View>
    </SkeletonPulse>
  )
}

export function LibraryGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <SkeletonPulse>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 20, rowGap: 16 }}>
        {Array.from({ length: count }, (_, index) => (
          <View key={index} layout={{ width: '48.3%', gap: 6 }}>
            <SkeletonBlock aspectRatio={2 / 3} />
            <SkeletonBlock width="78%" height={12} radius={3} />
            <SkeletonBlock width="40%" height={10} radius={3} />
          </View>
        ))}
      </View>
    </SkeletonPulse>
  )
}
