import { desktop } from '@/desktop'
import { useDesktopInteraction } from 'nitro-ui-desktop'
import { AnimationCurve, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import playIcon from '@/assets/icons/play.svg'
import { usePosterGrid } from '@/responsive'
import { type Title } from '@/data/catalog'
import { usePreferredArtwork } from '@/artwork-preferences'
import { detailArtwork, warmArtwork } from '@/remote-image'
import { useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

function useHoverArtwork(hovered: boolean) {
  const artRef = useRef<ViewRef>(null)
  const playRef = useRef<ViewRef>(null)
  const animRef = useRef<Animator | null>(null)
  const playAnimRef = useRef<Animator | null>(null)

  useLayoutEffect(() => {
    const play = playRef.current
    if (!desktop || !play) return
    play.opacity = hovered ? 1 : 0
  }, [])

  useEffect(() => {
    if (!desktop) return
    const art = artRef.current
    if (art) {
      animRef.current?.stopAnimation(true)
      const scale = hovered ? 1.045 : 1
      const anim = art.animate(0.2, AnimationCurve.EaseOut, () => {
        art.setScale(scale, scale, 1)
      })
      animRef.current = anim
      anim.startAnimation()
    }
    const play = playRef.current
    if (play) {
      playAnimRef.current?.stopAnimation(true)
      const pScale = hovered ? 1 : 0.86
      const anim = play.animate(0.18, AnimationCurve.EaseOut, () => {
        play.opacity = hovered ? 1 : 0
        play.setScale(pScale, pScale, 1)
      })
      playAnimRef.current = anim
      anim.startAnimation()
    }
    return () => {
      animRef.current?.stopAnimation(true)
      playAnimRef.current?.stopAnimation(true)
    }
  }, [hovered])

  return { artRef, playRef }
}

export const CARD_TITLE_SIZE = 12
export const CARD_TITLE_LINE_HEIGHT = 16
export const CARD_META_SIZE = 10.5
export const CARD_META_LINE_HEIGHT = 14

export { GRID_PADDING, GRID_GAP } from '@/layout-metrics'

export function useGridCardWidth() {
  return usePosterGrid().cardWidth
}

export function warmTitleArt(title: Title) {
  const { url } = detailArtwork(title)
  if (url) void warmArtwork(url).catch(() => {})
}

/** The shared title/subtitle block used by every poster card in the app. */
export function CardText({ title, subtitle }: { title: string; subtitle?: string }) {
  const colors = useColors()
  return (
    <View layout={{ gap: 1 }}>
      <Text
        weight="bold"
        fontSize={CARD_TITLE_SIZE}
        lineHeight={CARD_TITLE_LINE_HEIGHT}
        numberOfLines={1}
        color={colors.ink}
      >
        {title}
      </Text>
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
        layout={{ width, gap: desktop ? 8 : 6 }}
        pressScale={desktop ? 0.985 : 0.96}
      >
        <View layout={{ overflow: 'hidden' }} style={{ cornerRadius: desktop ? 10 : 8 }}>
          <View ref={artRef}>
            <Poster
              title={title}
              width={width}
              aspectRatio={2 / 3}
              radius={desktop ? 10 : 8}
              progress={progress}
              online={online}
              watched={watched}
            />
          </View>
        </View>
        <CardText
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
        layout={{ width: '100%', gap: desktop ? 8 : 6 }}
        pressScale={desktop ? 0.985 : 0.96}
      >
        <View layout={{ overflow: 'hidden' }} style={{ cornerRadius: desktop ? 10 : 8 }}>
          <View ref={artRef}>
            <Poster
              title={title}
              aspectRatio={2 / 3}
              radius={desktop ? 10 : 8}
              progress={progress}
              online={online}
              watched={watched}
            />
          </View>
        </View>
        <CardText title={title.name} subtitle={subtitle ?? (title.year ? String(title.year) : '')} />
      </Pressable>
    </View>
  )
}

/** 16:9 card for Continue Watching and Next Up rows. */
export function WideCard({
  title,
  width,
  label,
  progress,
  onPress,
  onLongPress,
  episode,
  online,
  watched,
}: {
  title: Title
  width: number
  label?: string
  progress?: number
  onPress: () => void
  onLongPress?: () => void
  /** Episode titles use a still; continue cards use the title backdrop. */
  episode?: { stillPath: string; obscured?: boolean }
  online?: boolean
  watched?: boolean
}) {
  const height = Math.round(width * (9 / 16))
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
  return (
    <View ref={cardRef}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        haptic="light"
        layout={{ width, gap: desktop ? 8 : 6 }}
        pressScale={desktop ? 0.985 : 0.97}
      >
        <View layout={{ width, height, overflow: 'hidden' }} style={{ cornerRadius: desktop ? 10 : 8 }}>
          <View ref={artRef} layout={{ width, height }}>
            <Poster
              title={title}
              path={path}
              obscured={episode?.obscured}
              width={width}
              height={height}
              radius={desktop ? 10 : 8}
              progress={progress}
              online={online}
              watched={watched}
            />
          </View>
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
        <CardText title={title.name} subtitle={label ?? `${title.year} · ${title.genres[0] ?? ''}`} />
      </Pressable>
    </View>
  )
}
