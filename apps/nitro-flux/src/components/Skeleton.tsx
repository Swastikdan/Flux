import { AnimationCurve, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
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

/** Pulses a view's opacity while `active`, the same shimmer rhythm as the web skeletons. */
export function usePulse(view: RefObject<ViewRef | null>, active = true) {
  useEffect(() => {
    if (!active) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let animator: Animator | null = null
    const step = (target: number, next: number) => {
      const node = view.current
      if (!live || !node) return
      animator = node.animate(0.68, AnimationCurve.EaseInOut, () => {
        node.opacity = target
      })
      animator.startAnimation()
      timer = setTimeout(() => step(next, target), 700)
    }
    step(0.55, 1)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      animator?.stopAnimation(true)
    }
  }, [view, active])
}

/** One native opacity pulse for the whole skeleton, not one timer per block. */
export function SkeletonPulse({ children }: { children: ReactNode }) {
  const view = useRef<ViewRef>(null)
  usePulse(view)
  return <View ref={view}>{children}</View>
}

/** Shape of the Home shelves while the catalog is still arriving. */
export function HomeSkeleton({ top }: { top: number }) {
  return (
    <SkeletonPulse>
      <View layout={{ gap: 28, paddingBottom: 28 }}>
        <SkeletonBlock height={top + 520} radius={0} />
        {[0, 1, 2].map((row) => (
          <View key={row} layout={{ gap: 12 }}>
            <View layout={{ paddingHorizontal: 20 }}>
              <SkeletonBlock width={156} height={20} radius={5} />
            </View>
            <View layout={{ flexDirection: 'row', paddingLeft: 20, gap: 12 }}>
              {[0, 1, 2, 3].map((index) => (
                <SkeletonBlock key={index} width={150} aspectRatio={2 / 3} />
              ))}
            </View>
          </View>
        ))}
      </View>
    </SkeletonPulse>
  )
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
