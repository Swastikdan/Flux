import { desktop, tv, useDesktopInteraction, useSecondaryClick } from '@/desktop'
import previousIcon from '@/assets/icons/chevron-left.svg'
import nextIcon from '@/assets/icons/chevron-right.svg'
import plusIcon from '@/assets/icons/plus.svg'
import checkIcon from '@/assets/icons/check.svg'
import { useHeroLayout } from '@/responsive'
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
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import filmIcon from '@/assets/icons/film.svg'
import infoIcon from '@/assets/icons/info.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import starIcon from '@/assets/icons/star.svg'
import { episodesFor, mergeHybridSeasons, titleHasFile, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import { offlineUriFor } from '@/offline-downloads'
import { getMetadataPreferences, loadOnlineTitle } from '@/online'
import { isReleased, usePreviewAccess } from '@/preview-access'
import { openTrailer } from '@/trailer'
import { queryClient, queryKeys } from '@/query'
import {
  artworkColor,
  artworkPalette,
  heroArtwork,
  LOGO_SIZE,
  cachedArtworkColor,
  imageLoader,
  isArtworkCached,
  posterUrl,
  warmArtwork,
  type ArtworkPalette,
} from '@/remote-image'
import { useApp } from '@/state'
import { usePreferredArtwork } from '@/artwork-preferences'
import { artworkFadeToCanvas, alphaColor, gradient, minutesLabel, palettes, rgba, useColors } from '@/theme'
import { ArtworkImage, TitleLogo } from '@/components/ArtworkImage'
import { FactBar } from '@/components/FactBar'
import { Icon } from '@/components/Icon'
import { Button, ButtonGroup, CircleButton } from '@/components/Buttons'
import { Pressable } from '@/components/Pressable'
import { MotionAllowed } from '@/components/Shimmer'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const OVERLAY_HEIGHT = 164
const ADVANCE_MS = 5000
const SEG_HEIGHT = 4
const SEG_ACTIVE_WIDTH = 28
const SEG_INACTIVE_WIDTH = 12
const SEG_RADIUS = 2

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
  const { wide, heroHeight } = useHeroLayout()
  const insets = useSafeAreaInsets()
  const {
    preferences,
    online,
    offlineDownloads,
    matches,
    isWatchlisted,
    setWatchStatus,
    removeWatchlist,
  } = useApp()
  const { language, region } = getMetadataPreferences()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const motionAllowed = useContext(MotionAllowed)
  const [ambient, setAmbient] = useState<string | null>(null)
  const [interacting, setInteracting] = useState(false)
  const [outgoingArt, setOutgoingArt] = useState<{
    id: string
    url: string
    isPoster: boolean
  } | null>(null)
  const incomingArt = useRef<ViewRef>(null)
  const contentRef = useRef<ViewRef>(null)
  const progressBarRef = useRef<ViewRef>(null)
  const crossfadeAnimRef = useRef<Animator | null>(null)
  const contentAnimRef = useRef<Animator | null>(null)
  const progressAnimRef = useRef<Animator | null>(null)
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
  const {
    isPoster,
    path: art,
    url: artUrl,
  } = heroArtwork(current, wide, usePreferredArtwork(current?.id))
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
      artworkFadeToCanvas(
        heroTint,
        colors.backdrop,
        isPoster ? 0.36 : 0.32,
        isPoster ? 0.78 : 0.76,
      ),
    [heroTint, colors.backdrop, isPoster],
  )
  const bottomFade = useMemo(
    () => [rgba(colors.backdrop, 0), rgba(colors.backdrop, 1)],
    [colors.backdrop],
  )
  const topFeather = useMemo(
    () => [rgba(colors.backdrop, 0.4), rgba(colors.backdrop, 0)],
    [colors.backdrop],
  )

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
  const nextArtUrl = heroArtwork(next, wide).url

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
            void warmArtwork(posterUrl(detailed.logoPath, LOGO_SIZE)).catch(() => undefined)
          }
        })
        .catch(() => undefined)
    } else if (next?.logoPath) {
      void warmArtwork(posterUrl(next.logoPath, LOGO_SIZE)).catch(() => undefined)
    }
    if (desktop || paused || interacting || !motionAllowed) {
      progressAnimRef.current?.stopAnimation(true)
      progressAnimRef.current = null
      if (!motionAllowed) progressBarRef.current?.setTranslation(0, 0, 0)
      return
    }
    const bar = progressBarRef.current
    if (bar) {
      progressAnimRef.current?.stopAnimation(true)
      bar.setTranslation(-SEG_ACTIVE_WIDTH, 0, 0)
      const animator = bar.animate(ADVANCE_MS / 1000, AnimationCurve.Linear, () => {
        bar.setTranslation(0, 0, 0)
      })
      progressAnimRef.current = animator
      animator.startAnimation()
    }
    let live = true
    const timer = setTimeout(() => {
      if (live) switchSlideRef.current(nextIndex)
    }, ADVANCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
      progressAnimRef.current?.stopAnimation(true)
      progressAnimRef.current = null
    }
  }, [
    index,
    items.length,
    next,
    nextArtUrl,
    nextIndex,
    paused,
    interacting,
    motionAllowed,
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
      const velocity = recognizer.velocity(view)
      return Math.abs(velocity.x) > Math.abs(velocity.y) * 1.15 && Math.abs(velocity.x) > 55
    }
    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      if (state === GestureRecognizerState.Began) {
        setInteracting(true)
        return
      }
      if (state === GestureRecognizerState.Changed) return
      setInteracting(false)
      if (state === GestureRecognizerState.Cancelled) {
        swipeEndedAt.current = Date.now()
        return
      }
      if (state !== GestureRecognizerState.Ended) return
      swipeEndedAt.current = Date.now()
      const { x } = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const count = countRef.current
      if (count < 2) return
      const flickedBack =
        x !== 0 && Math.abs(velocity.x) > 150 && Math.sign(velocity.x) !== Math.sign(x)
      if (flickedBack || (Math.abs(x) < 48 && Math.abs(velocity.x) < 480)) return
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

  const preview = usePreviewAccess(desktop)
  const contextRef = useSecondaryClick(
    onLongPress ? () => currentRef.current && onLongPress(currentRef.current) : undefined,
  )

  if (!current) return null

  const match =
    current.source === 'local' && preferences.metadataEnabled ? matches[current.id] : undefined
  const seasonCount =
    match?.seasons && match.tmdbId === current.tmdbId
      ? mergeHybridSeasons(current.seasons, match.seasons).length
      : current.seasons?.length
  const facts = [
    current.kind === 'series' ? 'TV Show' : 'Movie',
    current.year ? String(current.year) : '',
    current.certification,
    current.kind === 'series'
      ? seasonCount
        ? `${seasonCount} ${seasonCount === 1 ? 'Season' : 'Seasons'}`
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
  const canStream =
    desktop && preview.allowed && Boolean(current.tmdbId) && isReleased(current)
  const trailer = online && (desktop || !canPlay) ? current.trailer : undefined
  const actionLabel =
    ratio >= 0.95 ? 'Watch again' : resuming ? `${minutesLeft} min left` : 'Start watching'
  const detailsPending =
    current.source === 'online' &&
    !current.onlineDetailsLoaded &&
    online &&
    slideDetailQuery.isPending

  if (desktop) {
    const saved = isWatchlisted(current.id)
    return (
      <View
        ref={contextRef}
        layout={{
          height: heroHeight,
          overflow: 'hidden',
          justifyContent: 'flex-end',
          paddingHorizontal: 32,
          paddingTop: 68,
          paddingBottom: 34,
        }}
        style={{ background: '#0A0A0A' }}
      >
        <View ref={artRef} layout={fill}>
          {artUrl ? (
            <ArtworkImage url={artUrl} recyclingKey={current.id} resizeMode="cover" />
          ) : null}
          <View
            isUserInteractionEnabled={false}
            layout={fill}
            style={{
              background: gradient(
                [rgba('#0A0A0A', 0.98), rgba('#0A0A0A', 0.78), rgba('#0A0A0A', 0.12), rgba('#0A0A0A', 0)],
                { x: 0, y: 0 },
                { x: 0.78, y: 0 },
              ),
            }}
          />
          <View
            isUserInteractionEnabled={false}
            layout={fill}
            style={{
              background: gradient(
                [rgba(colors.backdrop, 0), rgba(colors.backdrop, 1)],
                // A light canvas must not wash out the white copy and buttons.
                { x: 0, y: colors === palettes.light ? 0.9 : 0.56 },
                { x: 0, y: 1 },
              ),
            }}
          />
        </View>
        <View
          ref={contentRef}
          layout={{ width: '66%', maxWidth: 540, gap: 12, alignItems: 'flex-start' }}
        >
          <TitleLogo
            name={current.name}
            path={current.logoPath}
            width="86%"
            height={heroHeight < 400 ? 56 : 78}
            fontSize={34}
            lineHeight={40}
            align="start"
            detailsPending={detailsPending}
          />
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text
              weight="medium"
              color="rgba(255,255,255,0.9)"
              fontSize={13.5}
              numberOfLines={1}
              layout={{ flexShrink: 1 }}
            >
              {[...facts, ...genres.slice(0, 1)].filter(Boolean).join('  ·  ')}
            </Text>
            {current.rating > 0 ? (
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderWidth: 1,
                }}
                style={{ borderColor: 'rgba(255,255,255,0.42)', cornerRadius: 5 }}
              >
                <Icon source={starIcon} size={11} color="#FFFFFF" />
                <Text weight="bold" fontSize={11} color="#FFFFFF">
                  {current.rating.toFixed(1)}
                </Text>
              </View>
            ) : null}
          </View>
          {current.overview ? (
            <Text
              color="rgba(241,241,243,0.92)"
              fontSize={14.5}
              lineHeight={21}
              numberOfLines={heroHeight < 400 ? 2 : 3}
              textAlign="start"
            >
              {current.overview}
            </Text>
          ) : null}
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
            {canPlay || canStream ? (
              <Button
                icon={playIcon}
                label={resuming ? 'Resume' : 'Play'}
                size="large"
                background="#FFFFFF"
                color="#101012"
                onPress={() => onPlay(current)}
              />
            ) : null}
            {trailer ? (
              <Button
                icon={filmIcon}
                variant="tonal"
                label="Trailer"
                size="large"
                background="rgba(255,255,255,0.18)"
                color="#FFFFFF"
                onPress={() => void openTrailer(trailer).catch(() => onOpen(current))}
              />
            ) : null}
            <Button
              icon={infoIcon}
              variant="tonal"
              size="large"
              label="Details"
              background="rgba(255,255,255,0.18)"
              color="#FFFFFF"
              onPress={() => onOpen(current)}
            />
            <DesktopHeroCircleButton
              icon={saved ? checkIcon : plusIcon}
              tooltip={saved ? 'Remove from Watchlist' : 'Add to Watchlist'}
              onPress={() =>
                saved ? removeWatchlist(current.id) : setWatchStatus(current.id, 'watch-later')
              }
            />
          </View>
        </View>
        {items.length > 1 ? (
          <View
            layout={{
              position: 'absolute',
              right: 32,
              bottom: 34,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginRight: 6 }}>
              {items.map((item, i) => {
                const chosen = i === index
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => switchSlide(i)}
                    disabled={tv}
                    enforceMinSize={false}
                    layout={{ height: 20, justifyContent: 'center', paddingHorizontal: 2 }}
                  >
                    <View
                      layout={{ width: chosen ? 16 : 6, height: 6 }}
                      style={{
                        background: chosen ? '#FFFFFF' : 'rgba(255,255,255,0.38)',
                        cornerRadius: 999,
                      }}
                    />
                  </Pressable>
                )
              })}
            </View>
            <DesktopHeroCircleButton
              icon={previousIcon}
              tooltip="Previous"
              size={36}
              onPress={() => switchSlide((index + items.length - 1) % items.length)}
            />
            <DesktopHeroCircleButton
              icon={nextIcon}
              tooltip="Next"
              size={36}
              onPress={() => switchSlide((index + 1) % items.length)}
            />
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <View layout={{ height: heroHeight + insets.top, overflow: 'hidden' }}>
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
          gap: 10,
          paddingBottom: 2,
        }}
      >
        {canPlay || trailer ? (
          <ButtonGroup>
            {trailer ? (
              <Button
                joined
                icon={filmIcon}
                label="Trailer"
                onPress={() => {
                  void openTrailer(trailer).catch(() => onOpen(current))
                }}
              />
            ) : (
              <Button
                joined
                icon={playIcon}
                label={actionLabel}
                progress={resuming ? ratio : undefined}
                onPress={() => onPlay(current)}
              />
            )}
            <CircleButton
              joined
              size={52}
              iconSize={22}
              icon={infoIcon}
              background={palette.tonal}
              onPress={() => onOpen(current)}
            />
          </ButtonGroup>
        ) : (
          <Button
            icon={infoIcon}
            label="More info"
            variant="tonal"
            background={palette.tonal}
            onPress={() => onOpen(current)}
          />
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
          <View
            layout={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            }}
          >
            {motionAllowed ? (
              <Pressable
                onPress={() => setPaused((value) => !value)}
                haptic="selection"
                pressScale={0.9}
                enforceMinSize={false}
                layout={{
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon
                  source={paused ? playIcon : pauseIcon}
                  size={paused ? 11 : 12}
                  color={alphaColor(colors.ink, 0.85)}
                />
              </Pressable>
            ) : null}
            {items.map((item, dotIndex) => {
              const activeDot = dotIndex === index
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    switchSlide(dotIndex)
                    setPaused(false)
                  }}
                  haptic="selection"
                  pressScale={0.92}
                  enforceMinSize={false}
                  layout={{ height: 44, justifyContent: 'center', paddingHorizontal: 5 }}
                >
                  <View
                    layout={{
                      height: SEG_HEIGHT,
                      width: activeDot ? SEG_ACTIVE_WIDTH : SEG_INACTIVE_WIDTH,
                      overflow: 'hidden',
                    }}
                    style={{
                      background: activeDot
                        ? alphaColor(colors.brand, 0.28)
                        : alphaColor(colors.ink, 0.34),
                      cornerRadius: SEG_RADIUS,
                    }}
                  >
                    {activeDot ? (
                      <View
                        ref={progressBarRef}
                        layout={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: SEG_ACTIVE_WIDTH,
                          height: SEG_HEIGHT,
                        }}
                        style={{ background: colors.brand, cornerRadius: SEG_RADIUS }}
                      />
                    ) : null}
                  </View>
                </Pressable>
              )
            })}
          </View>
        ) : null}
      </View>
    </View>
  )
}

function DesktopHeroCircleButton({
  icon,
  tooltip,
  size = 44,
  onPress,
}: {
  icon: typeof previousIcon
  tooltip: string
  size?: number
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      tooltip={tooltip}
      hoverFill="rgba(255,255,255,0.32)"
      enforceMinSize={false}
      pressScale={0.93}
      layout={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      style={{ cornerRadius: 999, background: 'rgba(255,255,255,0.16)' }}
    >
      <Icon source={icon} size={Math.round(size * 0.46)} color="#FFFFFF" />
    </Pressable>
  )
}
