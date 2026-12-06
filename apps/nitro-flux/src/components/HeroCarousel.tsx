import {
  AnimationCurve,
  GestureRecognizerState,
  Image,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  useSafeAreaInsets,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import globeIcon from '@/assets/icons/globe.svg'
import infoIcon from '@/assets/icons/info.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import { titleHasFile, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import { loadOnlineTitle } from '@/online'
import { artworkColor, backdropUrl, imageLoader, isArtworkCached, mixHex, posterUrl, warmArtwork } from '@/remote-image'
import { canPlayOnline, useApp } from '@/state'
import { alphaColor, canvasFade, gradient, useColors } from '@/theme'
import { ArtworkImage, TitleLogo } from '@/components/ArtworkImage'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
// Matches the mobile hero: 600dp of key art, a 164dp action overlay and a
// 5-second rotation.
export const HERO_HEIGHT = 600
const OVERLAY_HEIGHT = 164
const ADVANCE_MS = 5000

export function HeroCarousel({
  items,
  onOpen,
  onPlay,
  progressFor,
  onAmbient,
  active = true,
}: {
  items: Title[]
  onOpen: (title: Title) => void
  onPlay: (title: Title) => void
  progressFor?: (title: Title) => { position: number; duration: number } | undefined
  onAmbient?: (color: string) => void
  /** Pauses rotation while another tab is visible. */
  active?: boolean
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, online } = useApp()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [ambient, setAmbient] = useState<string | null>(null)
  const [interacting, setInteracting] = useState(false)
  const [outgoingArt, setOutgoingArt] = useState<{ id: string; url: string; isPoster: boolean } | null>(null)
  const incomingArt = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const crossfadeAnimRef = useRef<Animator | null>(null)
  const contentAnimRef = useRef<Animator | null>(null)
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [readyArtUrl, setReadyArtUrl] = useState<string>()
  const [details, setDetails] = useState<Title>()
  const slide = items[index]
  const current = preferences.familyLevel === 'off' && details?.id === slide?.id ? details : slide
  const currentRef = useRef(current)
  currentRef.current = current
  const indexRef = useRef(index)
  indexRef.current = index
  const countRef = useRef(items.length)
  countRef.current = items.length
  const swipeEndedAt = useRef(0)
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const isPoster = Boolean(current?.posterPath)
  const art = current?.posterPath || current?.backdropPath
  const artUrl = current?.posterPath ? posterUrl(current.posterPath) : current?.backdropPath ? backdropUrl(current.backdropPath) : undefined
  const artReady = !artUrl || readyArtUrl === artUrl || isArtworkCached(artUrl)
  const switchSlideRef = useRef<(index: number) => void>(() => {})
  const heroTint = ambient ? mixHex(ambient, colors.canvas, 0.80) : colors.canvas
  const artFade = useMemo(
    () => canvasFade(heroTint, isPoster ? 0.24 : 0.34, isPoster ? 0.54 : 0.8),
    [heroTint, isPoster],
  )

  useEffect(() => {
    if (!active || slide?.source !== 'online' || preferences.familyLevel !== 'off') return
    let live = true
    void loadOnlineTitle(slide.id).then((next) => {
      if (live && next) setDetails(next)
    }).catch(() => {})
    return () => { live = false }
  }, [active, slide?.id, slide?.source, preferences.familyLevel, preferences.metadataLanguage, preferences.metadataRegion])

  useEffect(() => {
    if (!active) return
    if (!art) {
      setAmbient(null)
      return
    }
    let live = true
    void artworkColor(art).then((color) => {
      if (live) setAmbient(color)
    })
    return () => { live = false }
  }, [active, art])

  useEffect(() => {
    onAmbient?.(heroTint)
  }, [heroTint, onAmbient])
  const nextIndex = (index + 1) % Math.max(1, items.length)
  const next = items[nextIndex]
  const nextArtUrl = next?.posterPath ? posterUrl(next.posterPath) : next?.backdropPath ? backdropUrl(next.backdropPath) : undefined

  const switchSlide = (targetIndex: number) => {
    if (!items[targetIndex] || targetIndex === indexRef.current) return
    if (current && artUrl && artReady) setOutgoingArt({ id: current.id, url: artUrl, isPoster })
    setReadyArtUrl(undefined)
    indexRef.current = targetIndex
    setIndex(targetIndex)
  }
  switchSlideRef.current = switchSlide

  useEffect(() => {
    if (!active || !outgoingArt || !artUrl || artReady) return
    let live = true
    void warmArtwork(artUrl).then(() => {
      if (live) setReadyArtUrl(artUrl)
    }).catch(() => {
      if (live) setOutgoingArt(null)
    })
    return () => { live = false }
  }, [active, artReady, artUrl, outgoingArt])

  useLayoutEffect(() => {
    const node = incomingArt.current
    crossfadeAnimRef.current?.stopAnimation(true)
    crossfadeAnimRef.current = null
    if (crossfadeTimerRef.current) {
      clearTimeout(crossfadeTimerRef.current)
      crossfadeTimerRef.current = null
    }
    if (!artUrl) {
      if (outgoingArt) setOutgoingArt(null)
      return
    }
    if (!node || !artReady) return
    if (!outgoingArt) {
      node.opacity = 1
      return
    }
    node.opacity = 0
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    crossfadeAnimRef.current = animator
    animator.startAnimation()
    crossfadeTimerRef.current = setTimeout(() => {
      crossfadeTimerRef.current = null
      setOutgoingArt((value) => (value === outgoingArt ? null : value))
    }, 190)
  }, [artReady, artUrl, current?.id, outgoingArt])

  // The title card fades in on each slide so a swipe never slides the artwork
  // and copy as one block.
  useLayoutEffect(() => {
    const node = contentRef.current
    if (!node) return
    contentAnimRef.current?.stopAnimation(true)
    node.opacity = 0
    const animator = node.animate(0.26, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    contentAnimRef.current = animator
    animator.startAnimation()
  }, [current?.id])

  useEffect(() => {
    if (!active || items.length < 2) return
    if (nextArtUrl) void warmArtwork(nextArtUrl).catch(() => undefined)
    if (paused || interacting) return
    let live = true
    const timer = setTimeout(() => {
      if (live) switchSlideRef.current(nextIndex)
    }, ADVANCE_MS)
    return () => { live = false; clearTimeout(timer) }
  }, [index, items.length, nextArtUrl, nextIndex, paused, interacting, active])

  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      if (Date.now() - swipeEndedAt.current < 320) return
      const title = currentRef.current
      if (title) onOpenRef.current(title)
    }

    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      swipeEndedAt.current = Date.now()
      const velocity = recognizer.velocity(view)
      return Math.abs(velocity.x) > Math.abs(velocity.y) * 1.15 && Math.abs(velocity.x) > 55
    }
    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      if (state === GestureRecognizerState.Began) {
        setInteracting(true)
        return
      }
      if (state !== GestureRecognizerState.Ended && state !== GestureRecognizerState.Cancelled) return
      setInteracting(false)
      if (state !== GestureRecognizerState.Ended) return
      const { x } = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const count = countRef.current
      if (count < 2) return
      if (Math.abs(x) < 48 && Math.abs(velocity.x) < 480) return
      swipeEndedAt.current = Date.now()
      const direction = x !== 0 ? x : velocity.x
      const step = direction < 0 ? 1 : -1
      triggerHaptic('selection')
      switchSlideRef.current((indexRef.current + step + count) % count)
    }
    return [tap, pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of gestures) gesture.dispose()
    crossfadeAnimRef.current?.stopAnimation(true)
    contentAnimRef.current?.stopAnimation(true)
    if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current)
  }, [gestures])

  useEffect(() => {
    if (index >= items.length) setIndex(0)
  }, [index, items.length])

  if (!current) return null

  const meta = [
    current.kind === 'series' ? 'TV Show' : 'Movie',
    current.certification,
    current.year ? String(current.year) : '',
  ].filter(Boolean).join(' • ')

  const entry = progressFor?.(current)
  const ratio = entry && entry.duration > 0 ? Math.min(1, entry.position / entry.duration) : 0
  const resuming = Boolean(entry) && ratio > 0 && ratio < 0.95
  const minutesLeft = entry
    ? Math.max(1, Math.ceil((entry.duration - entry.position) / 60))
    : 0
  const canPlay = current.source === 'online' ? online && canPlayOnline(preferences) :
    current.source === 'server' ? online && preferences.mode !== 'local' && titleHasFile(current) : titleHasFile(current)
  const actionLabel = current.source === 'online' ? 'Play online' : ratio >= 0.95
    ? 'Watch again'
    : resuming ? `${minutesLeft} min left` : 'Start watching'
  const showOnlineBadge = current.source === 'online' && preferences.mode === 'hybrid'

  return (
    <View
      layout={{ height: HERO_HEIGHT + insets.top, overflow: 'hidden' }}
      style={{ background: heroTint }}
    >
      <View layout={fill}>
        {outgoingArt ? (
          <View layout={outgoingArt.isPoster ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 } : fill}>
            <Image
              image={imageLoader(outgoingArt.url)}
              decodeSize="view"
              resizeMode="cover"
              recyclingKey={`${outgoingArt.id}:${outgoingArt.url}`}
              layout={fill}
            />
            {outgoingArt.isPoster ? <View layout={fill} style={{ background: gradient(artFade) }} /> : null}
          </View>
        ) : null}
        {artUrl && (!outgoingArt || artReady) ? (
          <View ref={incomingArt} layout={isPoster ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 } : fill}>
            <ArtworkImage
              url={artUrl}
              recyclingKey={current.id}
            />
            {isPoster ? <View layout={fill} style={{ background: gradient(artFade) }} /> : null}
          </View>
        ) : null}
        {!isPoster ? <View layout={fill} style={{ background: gradient(artFade) }} /> : null}

        <View
          ref={contentRef}
          layout={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: OVERLAY_HEIGHT + 12,
            paddingHorizontal: 20,
            alignItems: 'center',
            gap: 12,
          }}
        >
          <TitleLogo path={current.logoPath} name={current.name} width="88%" height={96} fontSize={28} lineHeight={32} />
          {!!meta || showOnlineBadge ? (
            <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, width: '100%' }}>
              {!!meta && (
                <Text weight="bold" fontSize={13} textAlign="center" color={colors.ink}>
                  {meta}
                </Text>
              )}
              {showOnlineBadge ? <Icon source={globeIcon} size={13} color={colors.ink} /> : null}
            </View>
          ) : null}
        </View>
      </View>
      <View layout={fill} gestureRecognizers={gestures} />

      <View
        layout={{
          position: 'absolute',
          left: 24,
          right: 24,
          bottom: 0,
          height: OVERLAY_HEIGHT,
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 12,
          paddingBottom: 6,
        }}
      >
        <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          {canPlay ? <Pressable
            onPress={() => onPlay(current)}
            haptic="light"
            layout={{
              minHeight: 52,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              paddingHorizontal: 24,
            }}
            style={{ background: colors.brand, cornerRadius: 999 }}
          >
            <Icon source={playIcon} size={20} color={colors.onBrand} />
            {resuming ? (
              <View
                layout={{ width: 40, height: 6, overflow: 'hidden' }}
                style={{ background: alphaColor(colors.onBrand, 0.25), cornerRadius: 999 }}
              >
                <View
                  layout={{ height: 6, width: `${ratio * 100}%` }}
                  style={{ background: colors.onBrand, cornerRadius: 999 }}
                />
              </View>
            ) : null}
            <Text weight="bold" fontSize={14} color={colors.onBrand}>
              {actionLabel}
            </Text>
          </Pressable> : null}
          <Pressable
            onPress={() => onOpen(current)}
            haptic="light"
            layout={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: alphaColor(colors.ink, 0.14), cornerRadius: 999 }}
          >
            <Icon source={infoIcon} size={24} color={colors.ink} />
          </Pressable>
        </View>

        <View layout={{ width: '100%', minHeight: 40, justifyContent: 'center' }}>
          {!!current.overview && (
            <Text
              weight="regular"
              fontSize={13}
              lineHeight={18}
              textAlign="center"
              numberOfLines={2}
              color={alphaColor(colors.ink, 0.7)}
            >
              {current.overview}
            </Text>
          )}
        </View>

        {items.length > 1 ? (
          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
            <Pressable
              onPress={() => setPaused((value) => !value)}
              haptic="selection"
              pressScale={0.9}
              layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon source={paused ? playIcon : pauseIcon} size={paused ? 14 : 16} color={colors.ink} />
            </Pressable>
            {items.map((item, dotIndex) => {
              const active = dotIndex === index
              const distance = Math.abs(dotIndex - index)
              const size = distance <= 1 ? 8 : distance === 2 ? 6 : 4
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    switchSlide(dotIndex)
                    setPaused(false)
                  }}
                  haptic="selection"
                  pressScale={0.9}
                  layout={{ height: 44, justifyContent: 'center', paddingHorizontal: 6 }}
                >
                  <View
                    layout={{ height: active ? 8 : size, width: active ? 24 : size }}
                    style={{
                      background: active ? colors.ink : alphaColor(colors.ink, 0.4),
                      cornerRadius: 999,
                    }}
                  />
                </Pressable>
              )
            })}
          </View>
        ) : null}
      </View>
    </View>
  )
}
