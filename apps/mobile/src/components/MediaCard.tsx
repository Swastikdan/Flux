import { desktop, tv, useDesktopInteraction } from '@/desktop'
import { AnimationCurve, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import playIcon from '@/assets/icons/play.svg'
import { wideCardHeight } from '@/layout-metrics'
import { usePosterGrid } from '@/responsive'
import { type Title } from '@/data/catalog'
import { usePreferredArtwork } from '@/artwork-preferences'
import { detailArtwork, warmArtwork } from '@/remote-image'
import { gradient, rgba, useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { MarqueeText } from '@/components/MarqueeText'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { ProgressRing } from '@/components/ProgressRing'
import { MotionAllowed } from '@/components/Shimmer'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

/** Zooms a card's artwork under the pointer and fades in its play button. */
export function useHoverArtwork(hovered: boolean, playShown = hovered) {
  const motionAllowed = useContext(MotionAllowed)
  const artRef = useRef<ViewRef>(null)
  const playRef = useRef<ViewRef>(null)
  const animRef = useRef<Animator | null>(null)
  const playAnimRef = useRef<Animator | null>(null)

  useLayoutEffect(() => {
    const play = playRef.current
    if (!desktop || !play) return
    play.opacity = playShown ? 1 : 0
  }, [])

  useEffect(() => {
    // A remote never hovers, so TV keeps the resting state.
    if (!desktop || tv) return
    const art = artRef.current
    const play = playRef.current
    if (!motionAllowed) {
      art?.setScale(1, 1, 1)
      play?.setScale(1, 1, 1)
      if (play) play.opacity = playShown ? 1 : 0
      return
    }
    if (art) {
      animRef.current?.stopAnimation(true)
      const scale = hovered ? 1.025 : 1
      const anim = art.animate(0.18, AnimationCurve.EaseOut, () => {
        art.setScale(scale, scale, 1)
      })
      animRef.current = anim
      anim.startAnimation()
    }
    if (play) {
      playAnimRef.current?.stopAnimation(true)
      const pScale = playShown ? 1 : 0.86
      const anim = play.animate(0.18, AnimationCurve.EaseOut, () => {
        play.opacity = playShown ? 1 : 0
        play.setScale(pScale, pScale, 1)
      })
      playAnimRef.current = anim
      anim.startAnimation()
    }
    return () => {
      animRef.current?.stopAnimation(true)
      playAnimRef.current?.stopAnimation(true)
    }
  }, [hovered, playShown, motionAllowed])

  return { artRef, playRef }
}

export const CARD_TITLE_SIZE = desktop ? 14 : 12
export const CARD_TITLE_LINE_HEIGHT = desktop ? 18 : 16
export const CARD_META_SIZE = desktop ? 12 : 10.5
export const CARD_META_LINE_HEIGHT = desktop ? 16 : 14
/** Between a card's artwork and its title. */
export const CARD_TEXT_GAP = desktop ? 8 : 6
const WIDE_RADIUS = desktop ? 14 : 8

export { GRID_PADDING, GRID_GAP } from '@/layout-metrics'

export function useGridCardWidth() {
  return usePosterGrid().cardWidth
}

export function warmTitleArt(title: Title) {
  const { url } = detailArtwork(title)
  if (url) void warmArtwork(url).catch(() => {})
}

/** The shared title/subtitle block used by every poster card in the app. */
export function CardText({
  title,
  subtitle,
  hovered = false,
}: {
  title: string
  subtitle?: string
  hovered?: boolean
}) {
  const colors = useColors()
  return (
    <View layout={{ gap: 1 }}>
      <MarqueeText
        hovered={hovered}
        weight="bold"
        fontSize={CARD_TITLE_SIZE}
        lineHeight={CARD_TITLE_LINE_HEIGHT}
        color={colors.ink}
      >
        {title}
      </MarqueeText>
      {subtitle ? (
        <Text
          weight="regular"
          fontSize={CARD_META_SIZE}
          lineHeight={CARD_META_LINE_HEIGHT}
          numberOfLines={1}
          color={colors.muted}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  )
}

export function MediaCard({
  title,
  width,
  progress,
  onPress,
  onLongPress,
  subtitle,
  online,
  watched,
}: {
  title: Title
  width: number
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  subtitle?: string
  online?: boolean
  watched?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const cardRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  const { artRef } = useHoverArtwork(hovered)
  useDesktopInteraction(desktop ? cardRef : emptyRef, {
    cursor: 'pointer',
    onHoverChange: (next) => setHovered(next),
  })
  return (
    <View ref={cardRef}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        layout={{ width, gap: CARD_TEXT_GAP }}
        pressScale={desktop ? 0.985 : 0.96}
      >
        <View layout={{ overflow: 'hidden' }} style={{ cornerRadius: desktop ? 10 : 8 }}>
          <Poster
            title={title}
            width={width}
            aspectRatio={2 / 3}
            radius={desktop ? 10 : 8}
            progress={progress}
            online={online}
            watched={watched}
            artRef={desktop ? artRef : undefined}
          />
        </View>
        <CardText
          hovered={hovered}
          title={title.name}
          subtitle={
            subtitle ??
            [title.year ? String(title.year) : '', title.kind === 'series' ? 'TV Show' : 'Movie']
              .filter(Boolean)
              .join(' · ')
          }
        />
      </Pressable>
    </View>
  )
}

export function GridCard({
  title,
  progress,
  onPress,
  onLongPress,
  subtitle,
  online,
  watched,
  width = '31.5%',
}: {
  title: Title
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  subtitle?: string
  online?: boolean
  watched?: boolean
  width?: number | `${number}%`
}) {
  const [hovered, setHovered] = useState(false)
  const cardRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  const { artRef } = useHoverArtwork(hovered)
  useDesktopInteraction(desktop ? cardRef : emptyRef, {
    cursor: 'pointer',
    onHoverChange: (next) => setHovered(next),
  })
  return (
    <View ref={cardRef} layout={{ width }}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        layout={{ width: '100%', gap: CARD_TEXT_GAP }}
        pressScale={desktop ? 0.985 : 0.96}
      >
        <View layout={{ overflow: 'hidden' }} style={{ cornerRadius: desktop ? 10 : 8 }}>
          <Poster
            title={title}
            aspectRatio={2 / 3}
            radius={desktop ? 10 : 8}
            progress={progress}
            online={online}
            watched={watched}
            artRef={desktop ? artRef : undefined}
          />
        </View>
        <CardText
          hovered={hovered}
          title={title.name}
          subtitle={subtitle ?? (title.year ? String(title.year) : '')}
        />
      </Pressable>
    </View>
  )
}

function WideBadge({ label }: { label: string }) {
  return (
    <View
      layout={{ height: 20, paddingHorizontal: 7, justifyContent: 'center' }}
      style={{ background: 'rgba(0,0,0,0.72)', cornerRadius: 8 }}
    >
      <Text weight="bold" fontSize={10.5} lineHeight={13} color="#FFFFFF">
        {label}
      </Text>
    </View>
  )
}

/** Desktop wide cards carry their text on the artwork. */
function WideOverlay({
  title,
  subtitle,
  badge,
  progress,
  hovered,
}: {
  title: string
  subtitle: string
  hovered: boolean
  badge?: string
  progress?: number
}) {
  return (
    <View
      isUserInteractionEnabled={false}
      layout={{ ...fill, justifyContent: 'space-between', padding: 10 }}
      style={{
        background: gradient([rgba('#000000', 0), rgba('#000000', 0), rgba('#000000', 0.8)], undefined, undefined, [
          0, 0.4, 1,
        ]),
      }}
    >
      <View layout={{ flexDirection: 'row' }}>
        {badge ? <WideBadge label={badge} /> : null}
      </View>
      <View layout={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <View layout={{ flex: 1, minWidth: 0, gap: 1 }}>
          <MarqueeText hovered={hovered} weight="bold" fontSize={14} lineHeight={18} color="#FFFFFF">
            {title}
          </MarqueeText>
          <MarqueeText
            hovered={hovered}
            fontSize={11.5}
            lineHeight={15}
            color="rgba(255,255,255,0.64)"
          >
            {subtitle}
          </MarqueeText>
        </View>
        {progress ? <ProgressRing value={progress} /> : null}
      </View>
    </View>
  )
}

/** Landscape card for Continue Watching and Next Up rows. */
export function WideCard({
  title,
  width,
  label,
  progress,
  onPress,
  onLongPress,
  episode,
  episodeName,
  badge,
  online,
  watched,
}: {
  title: Title
  width: number
  label?: string
  /** Desktop only: the episode leads and the show goes below it. */
  episodeName?: string
  badge?: string
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  /** Episode titles use a still; continue cards use the title backdrop. */
  episode?: { stillPath: string; obscured?: boolean }
  online?: boolean
  watched?: boolean
}) {
  const height = desktop ? wideCardHeight(width) : Math.round(width * (9 / 16))
  const [hovered, setHovered] = useState(false)
  const cardRef = useRef<ViewRef>(null)
  const emptyRef = useRef<ViewRef>(null)
  const { artRef, playRef } = useHoverArtwork(hovered)
  useDesktopInteraction(desktop ? cardRef : emptyRef, {
    cursor: 'pointer',
    onHoverChange: (next) => setHovered(next),
  })
  const preferred = usePreferredArtwork(title.id)
  const path =
    episode?.stillPath ??
    preferred.backdropPath ??
    title.backdropPath ??
    preferred.posterPath ??
    title.posterPath
  const subtitle = label ?? `${title.year} · ${title.genres[0] ?? ''}`
  return (
    <View ref={cardRef}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        layout={{ width, gap: CARD_TEXT_GAP }}
        pressScale={desktop ? 0.985 : 0.97}
      >
        <View layout={{ width, height, overflow: 'hidden' }} style={{ cornerRadius: WIDE_RADIUS }}>
          <Poster
            title={title}
            path={path}
            obscured={episode?.obscured}
            width={width}
            height={height}
            radius={WIDE_RADIUS}
            progress={desktop ? undefined : progress}
            online={online}
            watched={watched}
            showBadge={desktop ? false : undefined}
            artRef={desktop ? artRef : undefined}
          />
          {desktop ? (
            <WideOverlay
              title={episodeName ?? title.name}
              subtitle={episodeName ? title.name : subtitle}
              badge={badge}
              progress={progress}
              hovered={hovered}
            />
          ) : null}
          {desktop ? (
            <View
              isUserInteractionEnabled={false}
              layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                ref={playRef}
                layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                style={{
                  background: 'rgba(255,255,255,0.95)',
                  cornerRadius: 999,
                  opacity: 0,
                  boxShadow: [
                    { offsetX: 0, offsetY: 4, blurRadius: 16, spreadDistance: 0, color: 0x00000059 },
                  ],
                }}
              >
                <Icon source={playIcon} size={20} color="#101012" />
              </View>
            </View>
          ) : null}
        </View>
        {desktop ? null : <CardText title={title.name} subtitle={subtitle} />}
      </Pressable>
    </View>
  )
}
