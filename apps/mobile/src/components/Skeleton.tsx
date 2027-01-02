import { desktop } from '@/desktop'
import { desktopGap, desktopGutter, desktopSectionGap, metrics, wideCardHeight } from '@/layout-metrics'
import { View } from 'nitro-ui-renderer'
import { useHeroLayout, usePosterGrid } from '@/responsive'
import {
  CARD_META_LINE_HEIGHT,
  CARD_TEXT_GAP,
  CARD_TITLE_LINE_HEIGHT,
  GRID_GAP,
  GRID_PADDING,
  useGridCardWidth,
} from '@/components/MediaCard'
import { ShimmerBlock as SkeletonBlock } from '@/components/Shimmer'
import { useColors } from '@/theme'

export { SkeletonBlock }

/** A bar centred in the line of text it stands for, so the text lands in the same place. */
export function SkeletonLine({
  width,
  line,
  bar = Math.round(line * 0.62),
}: {
  width: number | `${number}%`
  line: number
  bar?: number
}) {
  return (
    <View layout={{ width: '100%', height: line, justifyContent: 'center' }}>
      <SkeletonBlock width={width} height={bar} radius={4} />
    </View>
  )
}

/** Shape of Home while the catalog is still arriving. */
export function HomeSkeleton({
  top,
  heroOnly = false,
  resume = false,
}: {
  top: number
  heroOnly?: boolean
  /** The first shelf will be the wide Continue Watching cards. */
  resume?: boolean
}) {
  return desktop ? (
    <DesktopHomeSkeleton heroOnly={heroOnly} resume={resume} />
  ) : (
    <PhoneHomeSkeleton top={top} heroOnly={heroOnly} />
  )
}

/** Mirrors the desktop HeroCarousel and CatalogRow. */
function DesktopHomeSkeleton({ heroOnly, resume }: { heroOnly: boolean; resume: boolean }) {
  const { heroHeight } = useHeroLayout()
  const poster = usePosterGrid('poster')
  const wide = usePosterGrid('wide')
  return (
    <View>
      <View
        layout={{
          height: heroHeight,
          justifyContent: 'flex-end',
          paddingHorizontal: desktopGutter,
          paddingBottom: 34,
        }}
      >
        <View layout={{ width: '66%', maxWidth: 540, gap: 12 }}>
          <SkeletonBlock width={300} height={heroHeight < 400 ? 56 : 78} />
          <SkeletonLine width={330} line={20} />
          <View>
            {(['100%', '94%', '58%'] as const).slice(heroHeight < 400 ? 1 : 0).map((width) => (
              <SkeletonLine key={width} width={width} line={21} />
            ))}
          </View>
          <View
            layout={{
              flexDirection: 'row',
              gap: 4,
              marginTop: 6,
              overflow: 'hidden',
              alignSelf: 'flex-start',
            }}
            style={{ cornerRadius: 999 }}
          >
            <SkeletonBlock width={118} height={44} radius={10} />
            <SkeletonBlock width={122} height={44} radius={10} />
            <SkeletonBlock width={44} height={44} radius={10} />
          </View>
        </View>
      </View>
      {!heroOnly &&
        [0, 1].map((row) => {
          const isWide = resume && row === 0
          const { cardWidth, columns } = isWide ? wide : poster
          return (
            <View key={row} layout={{ marginBottom: desktopSectionGap, gap: 12 }}>
              <View layout={{ height: 40, justifyContent: 'center', paddingHorizontal: desktopGutter }}>
                <SkeletonBlock width={190} height={18} radius={5} />
              </View>
              <View layout={{ flexDirection: 'row', paddingLeft: desktopGutter, gap: desktopGap }}>
                {Array.from({ length: isWide ? columns + 1 : columns }, (_, index) => (
                  <View key={index} layout={{ width: cardWidth, gap: CARD_TEXT_GAP }}>
                    <SkeletonBlock
                      width={cardWidth}
                      height={isWide ? wideCardHeight(cardWidth) : Math.round(cardWidth * 1.5)}
                      radius={isWide ? 14 : 10}
                    />
                    {isWide ? null : (
                      <View>
                        <SkeletonLine width="74%" line={CARD_TITLE_LINE_HEIGHT} />
                        <SkeletonLine width="42%" line={CARD_META_LINE_HEIGHT} />
                      </View>
                    )}
                  </View>
                ))}
              </View>
            </View>
          )
        })}
    </View>
  )
}

function PhoneHomeSkeleton({ top, heroOnly }: { top: number; heroOnly: boolean }) {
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
              {Array.from({ length: 4 }, (_, index) => (
                <SkeletonBlock key={index} width={cardWidth} aspectRatio={2 / 3} />
              ))}
            </View>
          </View>
        ))}
    </View>
  )
}

export function SearchRowsSkeleton({ rows = 3 }: { rows?: number }) {
  const gutter = desktop ? desktopGutter : metrics.gutter
  return (
    <View layout={{ gap: 2, paddingTop: 4 }}>
      <View layout={{ paddingHorizontal: gutter }}>
        <SkeletonBlock width={156} height={22} radius={5} />
      </View>
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          layout={{
            flexDirection: 'row',
            gap: 12,
            paddingHorizontal: gutter,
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

export function LibraryGridSkeleton({ count }: { count?: number }) {
  const desktopGrid = usePosterGrid('poster')
  const mobileCardWidth = useGridCardWidth()
  const cardWidth = desktop ? desktopGrid.cardWidth : mobileCardWidth
  const total = count ?? (desktop ? desktopGrid.columns * 2 : 6)
  return (
    <View
      layout={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        paddingHorizontal: desktop ? desktopGutter : GRID_PADDING,
        columnGap: desktop ? desktopGap : GRID_GAP,
        rowGap: desktop ? desktopGap : 14,
      }}
    >
      {Array.from({ length: total }, (_, index) => (
        <View key={index} layout={{ width: cardWidth, gap: 6 }}>
          <SkeletonBlock aspectRatio={2 / 3} />
          <SkeletonBlock width="78%" height={12} radius={3} />
          <SkeletonBlock width="40%" height={10} radius={3} />
        </View>
      ))}
    </View>
  )
}
