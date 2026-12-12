import { useQuery } from '@tanstack/react-query'
import {
  AnimationCurve,
  GestureRecognizerState,
  Image,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  useSafeAreaInsets,
  type Animator,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import infoIcon from '@/assets/icons/info.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import starIcon from '@/assets/icons/star.svg'
import { episodesFor, titleHasFile, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import { offlineUriFor } from '@/offline-downloads'
import { getMetadataPreferences, loadOnlineTitle } from '@/online'
import { queryClient, queryKeys } from '@/query'
import {
  artworkColor,
  artworkPalette,
  backdropUrl,
  cachedArtworkColor,
  imageLoader,
  isArtworkCached,
  posterUrl,
  warmArtwork,
  type ArtworkPalette,
} from '@/remote-image'
import { useApp } from '@/state'
import { artworkFadeToCanvas, alphaColor, gradient, minutesLabel, rgba, useColors } from '@/theme'
import { ArtworkImage, TitleLogo } from '@/components/ArtworkImage'
import { FactBar } from '@/components/FactBar'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
export const HERO_HEIGHT = 600
const OVERLAY_HEIGHT = 164
const ADVANCE_MS = 5000

export function HeroCarousel({
  items,
  onOpen,
  onPlay,
  onLongPress,
  progressFor,
  onAmbient,
  onHeroArt,
  artRef,
  active = true,
}: {
  items: Title[]
  onOpen: (title: Title) => void
  onPlay: (title: Title) => void
  onLongPress?: (title: Title) => void
  progressFor?: (title: Title) => { position: number; duration: number } | undefined
  onAmbient?: (palette: ArtworkPalette) => void
  onHeroArt?: (art: { url: string; isPoster: boolean; palette: ArtworkPalette } | null) => void
  artRef?: React.RefObject<ViewRef | null>
  /** Pauses rotation while another tab is visible. */
  active?: boolean
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, online, offlineDownloads } = useApp()
  const { language, region } = getMetadataPreferences()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [ambient, setAmbient] = useState<string | null>(null)
  const [interacting, setInteracting] = useState(false)
  const [outgoingArt, setOutgoingArt] = useState<{
    id: string
    url: string
    isPoster: boolean
  } | null>(null)
  const incomingArt = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const crossfadeAnimRef = useRef<Animator | null>(null)
  const contentAnimRef = useRef<Animator | null>(null)
  const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [readyArtUrl, setReadyArtUrl] = useState<string>()
  const slide = items[index]

  const slideDetailQuery = useQuery({
    queryKey: slide
      ? queryKeys.onlineTitle(slide.id, language, region)
      : ['online', 'title', 'none'],
    queryFn: () => loadOnlineTitle(slide!.id),
    enabled: Boolean(active && online && slide?.source === 'online' && !slide.onlineDetailsLoaded),
    initialData: slide?.onlineDetailsLoaded ? slide : undefined,
    staleTime: 10 * 60_000,
  })

  const details = slideDetailQuery.data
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
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress
  const isPoster = Boolean(current?.posterPath)
  const art = current?.posterPath || current?.backdropPath
  const artUrl = current?.posterPath
    ? posterUrl(current.posterPath)
    : current?.backdropPath
      ? backdropUrl(current.backdropPath)
      : undefined
  const artReady = !artUrl || readyArtUrl === artUrl || isArtworkCached(artUrl)
  const switchSlideRef = useRef<(index: number) => void>(() => {})
  const effectiveAmbient = ambient ?? (art ? cachedArtworkColor(art) : null)
  const palette = useMemo(
    () => artworkPalette(effectiveAmbient, colors),
    [effectiveAmbient, colors],
  )
  const heroTint = palette.backdrop
  const artFade = useMemo(
    () =>
      artworkFadeToCanvas(heroTint, colors.canvas, isPoster ? 0.36 : 0.32, isPoster ? 0.78 : 0.76),
    [heroTint, colors.canvas, isPoster],
  )
  const bottomFade = useMemo(
    () => [rgba(colors.canvas, 0), rgba(colors.canvas, 1)],
    [colors.canvas],
  )
  const topFeather = useMemo(() => [rgba('#000000', 0.4), rgba('#000000', 0)], [])

  useEffect(() => {
    if (!active) return
    if (!art) {
      setAmbient(null)
      return
    }
    const immediate = cachedArtworkColor(art)
    if (immediate) setAmbient(immediate)
    let live = true
    void artworkColor(art).then((color) => {
      if (live) setAmbient(color)
    })
    return () => {
      live = false
    }
  }, [active, art])

  useEffect(() => {
    onAmbient?.(palette)
  }, [palette, onAmbient])

  useEffect(() => {
    onHeroArt?.(artUrl ? { url: artUrl, isPoster, palette } : null)
  }, [artUrl, isPoster, palette, onHeroArt])

  const nextIndex = (index + 1) % Math.max(1, items.length)
  const next = items[nextIndex]
  const nextArtUrl = next?.posterPath
    ? posterUrl(next.posterPath)
    : next?.backdropPath
      ? backdropUrl(next.backdropPath)
      : undefined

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
    void warmArtwork(artUrl)
      .then(() => {
        if (live) setReadyArtUrl(artUrl)
      })
      .catch(() => {
        if (live) setOutgoingArt(null)
      })
    return () => {
      live = false
    }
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

  const previousContentId = useRef<string | undefined>(undefined)
  // The title card fades in on slide switches so a swipe never slides the artwork
  // and copy as one block, while initial mount renders immediately with the rest of Home.
  useLayoutEffect(() => {
    const node = contentRef.current
    const id = current?.id
    if (!node) return
    if (!previousContentId.current || previousContentId.current === id) {
      previousContentId.current = id
      node.opacity = 1
      return
    }
    previousContentId.current = id
    contentAnimRef.current?.stopAnimation(true)
    node.opacity = 0
    const animator = node.animate(0.24, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    contentAnimRef.current = animator
    animator.startAnimation()
  }, [current?.id])

  // Prefetch next slide's full details, logo, and artwork ahead of slide change so
  // the title card never swaps from plain text to logo image mid-display.
  useEffect(() => {
    if (!active || items.length < 2) return
    if (nextArtUrl) void warmArtwork(nextArtUrl).catch(() => undefined)
    if (next?.source === 'online' && online) {
      void queryClient
        .prefetchQuery({
          queryKey: queryKeys.onlineTitle(next.id, language, region),
          queryFn: () => loadOnlineTitle(next.id),
          staleTime: 10 * 60_000,
        })
        .then(() => {
          const detailed = queryClient.getQueryData<Title | null>(
            queryKeys.onlineTitle(next.id, language, region),
          )
          if (detailed?.logoPath) {
            void warmArtwork(posterUrl(detailed.logoPath, 'w500')).catch(() => undefined)
          }
        })
        .catch(() => undefined)
    } else if (next?.logoPath) {
      void warmArtwork(posterUrl(next.logoPath, 'w500')).catch(() => undefined)
    }
    if (paused || interacting) return
    let live = true
    const timer = setTimeout(() => {
      if (live) switchSlideRef.current(nextIndex)
    }, ADVANCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    index,
    items.length,
    next,
    nextArtUrl,
    nextIndex,
    paused,
    interacting,
    active,
    online,
    language,
    region,
  ])

  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      if (Date.now() - swipeEndedAt.current < 320) return
      const title = currentRef.current
      if (title) onOpenRef.current(title)
    }

    const longPress = new LongPressGestureRecognizer()
    longPress.minimumPressDuration = 0.42
    longPress.onLongPress = ({ state }) => {
      if (state !== GestureRecognizerState.Began) return
      const title = currentRef.current
      if (title && onLongPressRef.current) {
        triggerHaptic('longPress')
        onLongPressRef.current(title)
      }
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
      if (state !== GestureRecognizerState.Ended && state !== GestureRecognizerState.Cancelled)
        return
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
    return [tap, longPress, pan]
  }, [])

  useEffect(
    () => () => {
      for (const gesture of gestures) gesture.dispose()
      crossfadeAnimRef.current?.stopAnimation(true)
      contentAnimRef.current?.stopAnimation(true)
      if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current)
    },
    [gestures],
  )

  useEffect(() => {
    if (index >= items.length) setIndex(0)
  }, [index, items.length])

  if (!current) return null

  const facts = [
    current.kind === 'series' ? 'TV Show' : 'Movie',
    current.year ? String(current.year) : '',
    current.certification,
    current.kind === 'series'
      ? current.seasons?.length
        ? `${current.seasons.length} ${current.seasons.length === 1 ? 'Season' : 'Seasons'}`
        : ''
      : current.runtime
        ? minutesLabel(current.runtime)
        : '',
  ].filter(Boolean)
  const genres = current.genres.slice(0, 3)

  const entry = progressFor?.(current)
  const ratio = entry && entry.duration > 0 ? Math.min(1, entry.position / entry.duration) : 0
  const resuming = Boolean(entry) && ratio > 0 && ratio < 0.95
  const minutesLeft = entry ? Math.max(1, Math.ceil((entry.duration - entry.position) / 60)) : 0
  const targetSeason = current.kind === 'series' ? (current.seasons?.[0]?.number ?? 1) : undefined
  const targetEpisode =
    current.kind === 'series' && targetSeason != null
      ? (episodesFor(current, targetSeason)[0]?.episode ?? 1)
      : undefined
  const hasOffline = Boolean(offlineUriFor(offlineDownloads, current, targetSeason, targetEpisode))
  const canPlay = hasOffline || (current.source !== 'online' && titleHasFile(current))
  const actionLabel =
    ratio >= 0.95 ? 'Watch again' : resuming ? `${minutesLeft} min left` : 'Start watching'
  const detailsPending =
    current.source === 'online' &&
    !current.onlineDetailsLoaded &&
    online &&
    slideDetailQuery.isPending

  return (
    <View layout={{ height: HERO_HEIGHT + insets.top, overflow: 'hidden' }}>
      <View layout={fill}>
        <View ref={artRef} layout={fill}>
          {outgoingArt ? (
            <View
              layout={
                outgoingArt.isPoster
                  ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }
                  : fill
              }
            >
              <Image
                image={imageLoader(outgoingArt.url)}
                decodeSize="view"
                resizeMode="cover"
                recyclingKey={`${outgoingArt.id}:${outgoingArt.url}`}
                layout={fill}
              />
            </View>
          ) : null}
          {artUrl && (!outgoingArt || artReady) ? (
            <View
              ref={incomingArt}
              layout={
                isPoster
                  ? { position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }
                  : fill
              }
            >
              <ArtworkImage url={artUrl} recyclingKey={current.id} />
            </View>
          ) : null}
          <View isUserInteractionEnabled={false} layout={fill} style={{ background: artFade }} />
          <View
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 184 }}
            style={{ background: gradient(bottomFade) }}
          />
          <View
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 48 }}
            style={{ background: gradient(topFeather) }}
          />
        </View>

        <View
          ref={contentRef}
          layout={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: OVERLAY_HEIGHT + 12,
            paddingHorizontal: 20,
            alignItems: 'center',
            gap: 10,
          }}
        >
          <TitleLogo
            path={current.logoPath}
            name={current.name}
            width="88%"
            height={92}
            fontSize={28}
            lineHeight={32}
            detailsPending={detailsPending}
          />
          <View layout={{ alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%' }}>
            <FactBar
              facts={[
                ...facts.map((fact) => ({ label: fact })),
                ...(current.rating > 0
                  ? [{ icon: starIcon, label: current.rating.toFixed(1) }]
                  : []),
              ]}
            />
            {genres.length ? (
              <FactBar facts={genres.map((genre) => ({ label: genre }))} height={28} />
            ) : null}
          </View>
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
        {canPlay ? (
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
            <Pressable
              onPress={() => onPlay(current)}
              haptic="light"
              pressScale={0.99}
              layout={{
                minHeight: 52,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                paddingLeft: 22,
                paddingRight: 18,
              }}
              style={{ background: colors.brand, cornerRadius: 10 }}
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
            </Pressable>
            <Pressable
              onPress={() => onOpen(current)}
              haptic="light"
              pressScale={0.985}
              layout={{ width: 54, height: 52, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: palette.tonal, cornerRadius: 10 }}
            >
              <Icon source={infoIcon} size={22} color={colors.ink} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => onOpen(current)}
            haptic="light"
            layout={{
              width: 52,
              height: 52,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
            }}
            style={{ background: palette.tonal, borderColor: palette.border, cornerRadius: 999 }}
          >
            <Icon source={infoIcon} size={24} color={colors.ink} />
          </Pressable>
        )}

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
              <Icon
                source={paused ? playIcon : pauseIcon}
                size={paused ? 14 : 16}
                color={colors.ink}
              />
            </Pressable>
            {items.map((item, dotIndex) => {
              const activeDot = dotIndex === index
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
                    layout={{ height: activeDot ? 8 : size, width: activeDot ? 24 : size }}
                    style={{
                      background: activeDot ? colors.ink : alphaColor(colors.ink, 0.4),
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
