import { desktop } from '@/desktop'
import { desktopGutter, metrics } from '@/layout-metrics'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useMemo } from 'react'
import { desktopHeroHeight, useViewSize } from '@/responsive'
import { artworkFadeToCanvas, gradient, rgba, useColors } from '@/theme'
import { artworkPalette, type ArtworkPalette } from '@/remote-image'
import { ArtworkImage } from '@/components/ArtworkImage'
import { BackButton } from '@/components/Buttons'
import { SkeletonBlock, SkeletonLine } from '@/components/Skeleton'
import { TopFade } from '@/components/TopFade'

export function EpisodeRowSkeleton({
  horizontalPadding = metrics.gutter,
  showAction = false,
}: {
  horizontalPadding?: number
  showAction?: boolean
}) {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: horizontalPadding, paddingBottom: 8 }}>
      <View
        layout={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 10 }}
        style={{ background: colors.surface, cornerRadius: 18 }}
      >
        <SkeletonBlock width={142} aspectRatio={16 / 9} radius={12} />
        <View layout={{ flex: 1, gap: 6 }}>
          <View layout={{ height: 18, justifyContent: 'center' }}>
            <SkeletonBlock width="70%" height={14} radius={4} />
          </View>
          <View layout={{ gap: 6 }}>
            <SkeletonBlock width="94%" height={12} radius={3} />
            <SkeletonBlock width="72%" height={12} radius={3} />
          </View>
          <View layout={{ height: 14, justifyContent: 'center' }}>
            <SkeletonBlock width={60} height={11} radius={3} />
          </View>
        </View>
        {showAction ? <SkeletonBlock width={38} height={38} radius={999} /> : null}
      </View>
    </View>
  )
}

/** One row of the desktop episode grid. */
export function DesktopEpisodeRowSkeleton({ columns, cardWidth }: { columns: number; cardWidth: number }) {
  return (
    <View layout={{ flexDirection: 'row', gap: 18, paddingHorizontal: desktopGutter, paddingBottom: 28 }}>
      {Array.from({ length: columns }, (_, index) => (
        <View key={index} layout={{ width: cardWidth, gap: 9 }}>
          <SkeletonBlock width={cardWidth} height={Math.round((cardWidth * 9) / 16)} radius={13} />
          <SkeletonLine width="62%" line={20} />
          <View>
            <SkeletonLine width="96%" line={19} />
            <SkeletonLine width="84%" line={19} />
          </View>
          <SkeletonLine width="38%" line={15} />
        </View>
      ))}
    </View>
  )
}

/** The two-column facts on the desktop Details tab. */
export function DesktopFactsSkeleton() {
  return (
    <View
      layout={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: 18,
        paddingHorizontal: desktopGutter,
      }}
    >
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <View key={index} layout={{ width: '48%', gap: 6 }}>
          <SkeletonLine width={84} line={16} />
          <SkeletonLine width={index % 2 ? 150 : 210} line={20} />
        </View>
      ))}
    </View>
  )
}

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
  palette: providedPalette,
}: {
  onBack: () => void
  series: boolean
  artUrl?: string
  tint: string
  palette?: ArtworkPalette
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width, height } = useViewSize()
  const palette = useMemo(
    () => providedPalette ?? artworkPalette(null, colors),
    [colors, providedPalette],
  )
  const posterFade = useMemo(
    () => artworkFadeToCanvas(tint, colors.backdrop, 0.34, 0.94),
    [tint, colors.backdrop],
  )

  if (desktop) {
    const heroHeight = desktopHeroHeight(width, height)
    const columns = width >= 940 ? 4 : width >= 720 ? 3 : 2
    const cardWidth = Math.floor((width - 2 * desktopGutter - 18 * (columns - 1)) / columns)
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.backdrop }}>
        <ScrollView
          layout={{ flex: 1 }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator
        >
          <ScrollViewContent layout={{ paddingBottom: 48 }}>
            <View layout={{ minHeight: heroHeight, justifyContent: 'flex-end', overflow: 'hidden' }}>
              {artUrl ? (
                <>
                  <View layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
                    <ArtworkImage url={artUrl} resizeMode="cover" />
                  </View>
                  <View
                    layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                    style={{ background: posterFade }}
                  />
                </>
              ) : (
                <SkeletonBlock fill radius={0} />
              )}
              <View
                layout={{
                  paddingHorizontal: desktopGutter,
                  paddingTop: 70,
                  paddingBottom: 24,
                  gap: 13,
                  alignItems: 'flex-start',
                }}
              >
                <SkeletonBlock width={300} height={72} />
                <SkeletonLine width={330} line={17} />
                <View layout={{ width: '60%', maxWidth: 560 }}>
                  <SkeletonLine width="100%" line={22} />
                  <SkeletonLine width="72%" line={22} />
                </View>
                <View
                  layout={{
                    flexDirection: 'row',
                    gap: 4,
                    marginTop: 4,
                    overflow: 'hidden',
                    alignSelf: 'flex-start',
                  }}
                  style={{ cornerRadius: 999 }}
                >
                  <SkeletonBlock width={188} height={44} radius={10} />
                  <SkeletonBlock width={118} height={44} radius={10} />
                  <SkeletonBlock width={176} height={44} radius={10} />
                  <SkeletonBlock width={44} height={44} radius={10} />
                </View>
              </View>
            </View>

            <View layout={{ paddingHorizontal: desktopGutter, paddingTop: 10, paddingBottom: 16, gap: 18 }}>
              <View layout={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 22 }}>
                {(series ? [60, 52, 46] : [46, 52]).map((tab, index) => (
                  <SkeletonBlock key={index} width={tab} height={14} radius={4} />
                ))}
              </View>
              {series ? (
                <View
                  layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                >
                  <SkeletonBlock width={132} height={34} radius={999} />
                  <SkeletonBlock width={83} height={34} radius={999} />
                </View>
              ) : null}
            </View>
            {series ? (
              <DesktopEpisodeRowSkeleton columns={columns} cardWidth={cardWidth} />
            ) : (
              <View layout={{ paddingTop: 4 }}>
                <DesktopFactsSkeleton />
              </View>
            )}
          </ScrollViewContent>
        </ScrollView>
      </View>
    )
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.backdrop }}>
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        <ScrollViewContent layout={{ paddingBottom: 116 }}>
          <View layout={{ height: 440 + insets.top, overflow: 'hidden' }}>
            {artUrl ? (
              <>
                <View
                  layout={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }}
                >
                  <ArtworkImage url={artUrl} resizeMode="cover" />
                </View>
                <View
                  layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                  style={{ background: posterFade }}
                />
              </>
            ) : (
              <SkeletonBlock fill radius={0} />
            )}
            <View
              layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 56 }}
              style={{ background: gradient([rgba(colors.backdrop, 0.4), rgba(colors.backdrop, 0)]) }}
            />
            <View
              layout={{
                position: 'absolute',
                bottom: 28,
                left: metrics.gutter,
                right: metrics.gutter,
                alignItems: 'center',
              }}
            >
              <View
                layout={{
                  width: '78%',
                  height: 92,
                  maxWidth: 520,
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                }}
              >
                <SkeletonBlock width="66%" height={52} radius={10} />
              </View>
            </View>
          </View>

          <View layout={{ paddingHorizontal: metrics.gutter, gap: 18, paddingTop: 16 }}>
            <View
              layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}
            >
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  overflow: 'hidden',
                }}
                style={{ cornerRadius: 999 }}
              >
                <SkeletonBlock width={64} height={30} radius={7} />
                <SkeletonBlock width={48} height={30} radius={7} />
                <SkeletonBlock width={84} height={30} radius={7} />
                <SkeletonBlock width={54} height={30} radius={7} />
              </View>
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  overflow: 'hidden',
                }}
                style={{ cornerRadius: 999 }}
              >
                <SkeletonBlock width={72} height={30} radius={7} />
                <SkeletonBlock width={58} height={30} radius={7} />
                <SkeletonBlock width={68} height={30} radius={7} />
              </View>
            </View>

            <View layout={{ alignItems: 'center' }}>
              <SkeletonBlock width={176} height={46} radius={999} />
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

            <SkeletonBlock width="100%" height={48} radius={999} />

            {series ? (
              <View layout={{ gap: 16 }}>
                <View
                  layout={{
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <SkeletonBlock width={132} height={44} radius={14} />
                  <View layout={{ flexDirection: 'row', gap: 8 }}>
                    <SkeletonBlock width={44} height={44} radius={999} />
                    <SkeletonBlock width={44} height={44} radius={999} />
                  </View>
                </View>
                <View>
                  {[0, 1, 2, 3].map((index) => (
                    <EpisodeRowSkeleton key={index} horizontalPadding={0} />
                  ))}
                </View>
              </View>
            ) : (
              <View
                layout={{ overflow: 'hidden', gap: metrics.groupGap }}
                style={{ cornerRadius: metrics.groupRadius }}
              >
                {[0, 1, 2, 3, 4].map((index) => (
                  <View
                    key={index}
                    layout={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingHorizontal: 16,
                      paddingVertical: 14,
                      borderWidth: 1,
                    }}
                    style={{
                      background: colors.surface,
                      borderColor: colors.line,
                      cornerRadius: metrics.rowRadius,
                    }}
                  >
                    <SkeletonBlock width={72} height={13} radius={4} />
                    <SkeletonBlock width="58%" height={15} radius={4} />
                  </View>
                ))}
              </View>
            )}
          </View>
        </ScrollViewContent>
      </ScrollView>

      <TopFade color={colors.backdrop} />
      <View
        layout={{
          position: 'absolute',
          top: insets.top + 12,
          left: 16,
          right: 16,
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <BackButton onPress={onBack} />
        <SkeletonBlock width={48} height={48} radius={999} />
      </View>

      <View
        layout={{
          position: 'absolute',
          left: 16,
          right: 16,
          bottom: Math.max(insets.bottom, 12),
          padding: 8,
          borderWidth: metrics.hairline,
        }}
        style={{
          background: palette.surface,
          borderColor: palette.border,
          cornerRadius: 999,
          boxShadow: colors.shadows.dockShadow,
        }}
      >
        <View
          layout={{ flexDirection: 'row', gap: 4, overflow: 'hidden' }}
          style={{ cornerRadius: 999 }}
        >
          <View layout={{ flex: 1 }}>
            <SkeletonBlock width="100%" height={52} radius={10} />
          </View>
          <SkeletonBlock width={64} height={52} radius={10} />
        </View>
      </View>
    </View>
  )
}
