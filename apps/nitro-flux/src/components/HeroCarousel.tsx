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
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import globeIcon from '@/assets/icons/globe.svg'
import infoIcon from '@/assets/icons/info.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import { titleHasFile, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import { artworkColor, backdropUrl, imageLoader, isArtworkCached, mixHex, posterUrl, warmArtwork } from '@/remote-image'
import { canPlayOnline, useApp } from '@/state'
import { alphaColor, glass, gradient, rgba, useColors } from '@/theme'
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

function canvasFade(canvas: string, start = 0.34, end = 0.8, stops = 24) {
  const colors: number[] = []
  for (let index = 0; index < stops; index += 1) {
    const t = index / (stops - 1)
    let alpha = 0
    if (t >= end) alpha = 1
    else if (t > start) {
      const x = (t - start) / (end - start)
      alpha = x * x * (3 - 2 * x)
    }
    colors.push(rgba(canvas, alpha))
  }
  return colors
}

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
  const [outgoingArt, setOutgoingArt] = useState<{ id: string; url: string } | null>(null)
  const incomingArt = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const crossfadeAnimRef = useRef<Animator | null>(null)
  const contentAnimRef = useRef<Animator | null>(null)
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const switchTokenRef = useRef(0)
  const skipCrossfadeRef = useRef(false)
  const current = items[index]
  const currentRef = useRef(current)
  currentRef.current = current
  const indexRef = useRef(index)
  indexRef.current = index
  const countRef = useRef(items.length)
  countRef.current = items.length
  const swipeEndedAt = useRef(0)
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const art = current?.backdropPath || current?.posterPath
  const artUrl = current?.backdropPath ? backdropUrl(current.backdropPath) : current?.posterPath ? posterUrl(current.posterPath) : undefined
  const artUrlRef = useRef(artUrl)
  artUrlRef.current = artUrl
  const switchSlideRef = useRef<(index: number, waitForArt?: boolean) => void>(() => {})
  const heroTint = ambient ? mixHex(ambient, colors.canvas, 0.82) : colors.canvas

  useEffect(() => {
    if (!art) {
      setAmbient(null)
      return
    }
    let live = true
    void artworkColor(art).then((color) => {
      if (live) setAmbient(color)
    })
    return () => { live = false }
  }, [art])

  useEffect(() => {
    onAmbient?.(heroTint)
  }, [heroTint, onAmbient])
  const nextIndex = (index + 1) % Math.max(1, items.length)
  const next = items[nextIndex]
  const nextArtUrl = next?.backdropPath ? backdropUrl(next.backdropPath) : next?.posterPath ? posterUrl(next.posterPath) : undefined

  const switchSlide = useCallback((targetIndex: number, waitForArt = true) => {
    const targetItem = items[targetIndex]
    if (!targetItem) return
    const targetUrl = targetItem.backdropPath
      ? backdropUrl(targetItem.backdropPath)
      : targetItem.posterPath
        ? posterUrl(targetItem.posterPath)
        : undefined
    const token = ++switchTokenRef.current

    const commit = () => {
      if (switchTokenRef.current !== token) return
      const prevTitle = currentRef.current
      const prevUrl = artUrlRef.current
      if (prevTitle && prevUrl && prevTitle.id !== targetItem.id) {
        setOutgoingArt({ id: prevTitle.id, url: prevUrl })
      }
      skipCrossfadeRef.current = false
      setIndex(targetIndex)
    }

    if (!waitForArt || !targetUrl || isArtworkCached(targetUrl)) {
      commit()
      return
    }
    void warmArtwork(targetUrl).catch(() => undefined).then(commit)
  }, [items])
  switchSlideRef.current = switchSlide

  useLayoutEffect(() => {
    const node = incomingArt.current
    if (!node || !artUrl) return
    crossfadeAnimRef.current?.stopAnimation(true)
    crossfadeAnimRef.current = null
    if (crossfadeTimerRef.current) {
      clearTimeout(crossfadeTimerRef.current)
      crossfadeTimerRef.current = null
    }
    if (skipCrossfadeRef.current || !outgoingArt) {
      skipCrossfadeRef.current = false
      node.opacity = 1
      return
    }
    node.opacity = 0
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    crossfadeAnimRef.current = animator
    animator.startAnimation()
    const expectedId = outgoingArt.id
    crossfadeTimerRef.current = setTimeout(() => {
      crossfadeTimerRef.current = null
      setOutgoingArt((value) => (value?.id === expectedId ? null : value))
    }, 190)
  }, [artUrl, current?.id, outgoingArt])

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
    if (items.length < 2) return
    if (nextArtUrl) void warmArtwork(nextArtUrl).catch(() => undefined)
    if (paused || interacting || !active) return
    let live = true
    const timer = setTimeout(() => {
      if (live) switchSlide(nextIndex, true)
    }, ADVANCE_MS)
    return () => { live = false; clearTimeout(timer) }
  }, [index, items.length, nextArtUrl, nextIndex, paused, interacting, active, switchSlide])

  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      if (Date.now() - swipeEndedAt.current < 320) return
      const title = currentRef.current
      if (title) onOpenRef.current(title)
    }

    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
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
      switchSlideRef.current((indexRef.current + step + count) % count, true)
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
          <View layout={fill}>
            <Image
              image={imageLoader(outgoingArt.url)}
              decodeSize="view"
              resizeMode="cover"
              recyclingKey={`${outgoingArt.id}:${outgoingArt.url}`}
              layout={fill}
            />
          </View>
        ) : null}
        {artUrl ? (
          <View ref={incomingArt} layout={fill}>
            <ArtworkImage
              url={artUrl}
              recyclingKey={current.id}
            />
          </View>
        ) : null}
        <View layout={fill} style={{ background: gradient(canvasFade(heroTint)) }} />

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
            style={{ background: colors.brand, cornerRadius: 999, boxShadow: glass.pillShadow }}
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
            layout={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderWidth: 0.75 }}
            style={{ background: glass.pill, borderColor: glass.border, cornerRadius: 999 }}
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
                    switchSlide(dotIndex, true)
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
