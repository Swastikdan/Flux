import {
  GestureRecognizerState,
  Image,
  PanGestureRecognizer,
  View,
  useSafeAreaInsets,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useState } from 'react'
import globeIcon from '../assets/icons/globe.svg'
import infoIcon from '../assets/icons/info.svg'
import pauseIcon from '../assets/icons/pause.svg'
import playIcon from '../assets/icons/play.svg'
import { logoPath, type Title } from '../data/catalog'
import { imageLoader, posterUrl } from '../remote-image'
import { alphaColor, gradient, rgba, useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
// Matches the mobile hero: 600dp of key art, a 164dp action overlay and a
// 5-second rotation.
const HERO_HEIGHT = 600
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
}: {
  items: Title[]
  onOpen: (title: Title) => void
  onPlay: (title: Title) => void
  progressFor?: (title: Title) => { position: number; duration: number } | undefined
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const current = items[index]
  const loader = useMemo(
    () => (current ? imageLoader(posterUrl(current.posterPath, 'w780')) : undefined),
    [current?.posterPath],
  )
  const logo = current ? (current.logoPath ?? logoPath(current.id)) : undefined
  const logoLoader = useMemo(
    () => (logo ? imageLoader(posterUrl(logo, 'w500')) : undefined),
    [logo],
  )

  useEffect(() => {
    if (paused || items.length < 2) return
    const timer = setTimeout(() => setIndex((value) => (value + 1) % items.length), ADVANCE_MS)
    return () => clearTimeout(timer)
  }, [index, items.length, paused])

  useEffect(() => {
    if (index >= items.length) setIndex(0)
  }, [index, items.length])

  const swipe = useMemo(() => {
    const gesture = new PanGestureRecognizer()
    gesture.minimumNumberOfTouches = 1
    gesture.gestureRecognizerShouldBegin = (recognizer, view) => {
      const { x, y } = recognizer.translation(view)
      return Math.abs(x) > Math.abs(y)
    }
    gesture.onPan = (recognizer, view) => {
      if (recognizer.state !== GestureRecognizerState.Ended) return
      const { x } = recognizer.translation(view)
      if (Math.abs(x) < 48) return
      setIndex((value) => (value + (x < 0 ? 1 : items.length - 1)) % items.length)
    }
    return gesture
  }, [items.length])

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
  const actionLabel = resuming
    ? `${minutesLeft} min left`
    : current.kind === 'series'
      ? 'Start watching'
      : 'Play'

  return (
    <View
      layout={{ height: HERO_HEIGHT + insets.top, overflow: 'hidden' }}
      style={{ background: colors.canvas }}
      gestureRecognizers={[swipe]}
    >
      {loader ? <Image image={loader} resizeMode="cover" layout={fill} /> : null}
      <View layout={fill} style={{ background: gradient(canvasFade(colors.canvas)) }} />
      <Pressable onPress={() => onOpen(current)} layout={fill} pressScale={1} />

      <View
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
        {logoLoader ? (
          <View layout={{ width: '88%', maxWidth: 520, height: 96 }}>
            <Image image={logoLoader} resizeMode="contain" layout={fill} />
          </View>
        ) : (
          <Text
            weight="black"
            fontSize={28}
            lineHeight={32}
            textAlign="center"
            numberOfLines={2}
            color={colors.ink}
          >
            {current.name}
          </Text>
        )}
        {!!meta || current.source === 'online' ? (
          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, width: '100%' }}>
            {!!meta && (
              <Text weight="bold" fontSize={13} textAlign="center" color={colors.ink}>
                {meta}
              </Text>
            )}
            {current.source === 'online' ? <Icon source={globeIcon} size={13} color={colors.ink} /> : null}
          </View>
        ) : null}
      </View>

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
          <Pressable
            onPress={() => onPlay(current)}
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
          </Pressable>
          <Pressable
            onPress={() => onOpen(current)}
            layout={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: alphaColor(colors.ink, 0.12), cornerRadius: 999 }}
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
              layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginRight: 4 }}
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
                    setIndex(dotIndex)
                    setPaused(false)
                  }}
                  layout={{ height: 36, justifyContent: 'center', paddingHorizontal: 4 }}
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
