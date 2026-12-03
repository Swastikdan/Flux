import {
  GestureRecognizerState,
  Image,
  PanGestureRecognizer,
  View,
  useSafeAreaInsets,
} from 'nitro-ui-renderer'
import { useEffect, useMemo, useState } from 'react'
import infoIcon from '../assets/icons/info.svg'
import playIcon from '../assets/icons/play.svg'
import starIcon from '../assets/icons/star.svg'
import type { Title } from '../data/catalog'
import { imageLoader, posterUrl } from '../remote-image'
import { gradient, rgba, useColors } from '../theme'
import { Icon } from './Icon'
import { Pressable } from './Pressable'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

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
    () => current ? imageLoader(posterUrl(current.posterPath, 'w780')) : undefined,
    [current?.posterPath],
  )

  useEffect(() => {
    if (paused || items.length < 2) return
    const timer = setTimeout(() => setIndex((value) => (value + 1) % items.length), 6500)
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
    String(current.year),
  ].join(' • ')

  const entry = progressFor?.(current)
  const ratio = entry && entry.duration > 0 ? Math.min(1, entry.position / entry.duration) : 0
  const resuming = Boolean(entry) && ratio > 0 && ratio < 0.95
  const actionLabel = resuming
    ? `Resume · ${Math.max(1, Math.ceil((entry!.duration - entry!.position) / 60))} min left`
    : current.kind === 'series' ? 'Start watching' : 'Play'

  return (
    <View
      layout={{ height: 566, overflow: 'hidden' }}
      style={{ background: colors.canvas }}
      gestureRecognizers={[swipe]}
    >
      {loader ? <Image image={loader} resizeMode="cover" layout={fill} /> : null}
      <View layout={fill} style={{ background: gradient([rgba('#000000', 0.08), rgba('#000000', 0.42)]) }} />
      <View
        layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 110 }}
        style={{ background: gradient([rgba(colors.canvas, 0.92), rgba(colors.canvas, 0.3), rgba(colors.canvas, 0)]) }}
      />
      <View
        layout={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 360 }}
        style={{ background: gradient([rgba(colors.canvas, 0), rgba(colors.canvas, 0.72), rgba(colors.canvas, 1)], { x: 0, y: 0 }, { x: 0, y: 1 }) }}
      />
      <View layout={{ ...fill, justifyContent: 'flex-end', paddingHorizontal: 24, paddingBottom: 22, gap: 12 }}>
        <View layout={{ alignItems: 'center', gap: 8 }}>
          <Text weight="black" fontSize={42} lineHeight={45} textAlign="center" numberOfLines={2} color={colors.ink}>
            {current.name}
          </Text>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Icon source={starIcon} size={12} color={colors.ink} />
            <Text weight="bold" fontSize={12} color={colors.ink}>{current.rating.toFixed(1)}</Text>
            <Text weight="bold" fontSize={12} color={colors.muted}>{meta}</Text>
          </View>
        </View>

        <Text
          weight="regular"
          fontSize={13}
          lineHeight={18}
          numberOfLines={3}
          textAlign="center"
          color={colors.ink}
          style={{ opacity: 0.78 }}
          layout={{ paddingHorizontal: 8 }}
        >
          {current.overview}
        </Text>

        <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 4 }}>
          <Pressable
            onPress={() => onPlay(current)}
            layout={{ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 24 }}
            style={{ background: colors.brand, cornerRadius: 999 }}
          >
            <Icon source={playIcon} size={18} color={colors.onBrand} />
            {resuming ? (
              <View layout={{ width: 34, height: 5, overflow: 'hidden' }} style={{ background: 'rgba(0,0,0,0.18)', cornerRadius: 999 }}>
                <View layout={{ height: 5, width: `${ratio * 100}%` }} style={{ background: colors.onBrand, cornerRadius: 999 }} />
              </View>
            ) : null}
            <Text weight="bold" fontSize={14} color={colors.onBrand}>{actionLabel}</Text>
          </Pressable>
          <Pressable
            onPress={() => onOpen(current)}
            layout={{ width: 50, height: 50, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: 'rgba(255,255,255,0.16)', cornerRadius: 999 }}
          >
            <Icon source={infoIcon} size={22} color={colors.ink} />
          </Pressable>
        </View>

        {items.length > 1 ? (
          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 4 }}>
            {items.map((item, dotIndex) => {
              const active = dotIndex === index
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    setIndex(dotIndex)
                    setPaused(false)
                  }}
                  layout={{ height: 28, justifyContent: 'center', paddingHorizontal: 4 }}
                >
                  <View
                    layout={{ height: active ? 6 : 5, width: active ? 24 : 5 }}
                    style={{ background: active ? colors.ink : 'rgba(255,255,255,0.42)', cornerRadius: 999 }}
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
