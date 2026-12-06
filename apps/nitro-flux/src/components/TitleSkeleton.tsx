import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useMemo } from 'react'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import { alphaColor, canvasFade, gradient, rgba, useColors, useGlass } from '@/theme'
import { ArtworkImage } from '@/components/ArtworkImage'
import { CircleButton } from '@/components/Buttons'
import { GRID_GAP, useGridCardWidth } from '@/components/MediaCard'
import { ShimmerBlock as SkeletonBlock } from '@/components/Shimmer'
import { TopFade } from '@/components/TopFade'

/**
 * First paint for a title whose detail is still arriving. It mirrors the real
 * page (hero, facts, rating, synopsis, tabs, default tab, action bar) so the
 * content can replace it without moving any section.
 */
export function TitleSkeleton({
  onBack,
  series,
  artUrl,
  tint,
}: {
  onBack: () => void
  series: boolean
  artUrl?: string
  tint: string
}) {
  const colors = useColors()
  const glass = useGlass()
  const insets = useSafeAreaInsets()
  const cardWidth = useGridCardWidth()
  const posterFade = useMemo(() => canvasFade(tint, 0.24, 0.54), [tint])

  return (
    <View layout={{ flex: 1 }} style={{ background: tint }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: 116 }}>
          <View layout={{ height: 440 + insets.top, overflow: 'hidden' }} style={{ background: tint }}>
            {artUrl ? (
              <View layout={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }}>
                <ArtworkImage url={artUrl} resizeMode="cover" />
                <View layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} style={{ background: gradient(posterFade) }} />
              </View>
            ) : (
              <SkeletonBlock fill radius={0} />
            )}
            <View
              layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 90 }}
              style={{ background: gradient([rgba(tint, 0.86), rgba(tint, 0)]) }}
            />
            <View layout={{ position: 'absolute', bottom: 28, left: 20, right: 20, alignItems: 'center' }}>
              <View layout={{ width: '78%', height: 92, maxWidth: 520, justifyContent: 'flex-end', alignItems: 'center' }}>
                <SkeletonBlock width="66%" height={52} radius={10} />
              </View>
            </View>
          </View>

          <View layout={{ paddingHorizontal: 20, gap: 18, paddingTop: 16 }}>
            <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <SkeletonBlock width={64} height={28} radius={999} />
                <SkeletonBlock width={48} height={28} radius={999} />
                <SkeletonBlock width={84} height={28} radius={999} />
                <SkeletonBlock width={54} height={28} radius={999} />
              </View>
              <SkeletonBlock width={180} height={28} radius={999} />
            </View>

            <View layout={{ alignItems: 'center' }}>
              <SkeletonBlock width={194} height={52} radius={999} />
            </View>

            <View layout={{ gap: 8, minHeight: 132 }}>
              <View layout={{ gap: 8 }}>
                {['100%', '94%', '97%', '58%'].map((width) => (
                  <View key={width} layout={{ height: 22, justifyContent: 'center' }}>
                    <SkeletonBlock width={width as `${number}%`} height={14} />
                  </View>
                ))}
              </View>
              <SkeletonBlock width={92} height={16} />
            </View>

            <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(series ? [100, 132, 84] : [132, 84]).map((width) => (
                <SkeletonBlock key={width} width={width} height={44} radius={999} />
              ))}
            </View>

            {series ? (
              <View layout={{ gap: 16 }}>
                <View layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <SkeletonBlock width={92} height={17} />
                    <SkeletonBlock width={28} height={15} />
                  </View>
                  <View layout={{ flexDirection: 'row', gap: 8 }}>
                    <SkeletonBlock width={44} height={44} radius={999} />
                    <SkeletonBlock width={44} height={44} radius={999} />
                  </View>
                </View>
                {[0, 1, 2, 3].map((index) => (
                  <View key={index} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <SkeletonBlock width={148} aspectRatio={16 / 9} />
                    <View layout={{ flex: 1, gap: 8 }}>
                      <SkeletonBlock width="74%" height={14} />
                      <SkeletonBlock width="90%" height={11} />
                      <SkeletonBlock width="55%" height={11} />
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View layout={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: GRID_GAP, rowGap: 14 }}>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <View key={index} layout={{ width: cardWidth, gap: 6 }}>
                    <SkeletonBlock aspectRatio={2 / 3} />
                    <SkeletonBlock width="78%" height={12} radius={3} />
                    <SkeletonBlock width="40%" height={10} radius={3} />
                  </View>
                ))}
              </View>
            )}
          </View>
        </ScrollViewContent>
      </ScrollView>

      <TopFade color={tint} />
      <View layout={{ position: 'absolute', top: insets.top + 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' }}>
        <CircleButton
          icon={chevronLeft}
          onPress={onBack}
          size={48}
          iconSize={22}
          background={glass.hud}
          color={colors.ink}
          border={glass.border}
        />
        <SkeletonBlock width={48} height={48} radius={999} />
      </View>

      <View
        layout={{
          position: 'absolute',
          left: 16,
          right: 16,
          bottom: Math.max(insets.bottom, 12),
          padding: 8,
          flexDirection: 'row',
          gap: 10,
          borderWidth: 0.75,
        }}
        style={{ background: alphaColor(tint, 0.76), borderColor: glass.border, cornerRadius: 999, boxShadow: glass.dockShadow }}
      >
        <View layout={{ flex: 1 }}>
          <SkeletonBlock width="100%" height={52} radius={999} />
        </View>
        <SkeletonBlock width={52} height={52} radius={999} />
      </View>
    </View>
  )
}
