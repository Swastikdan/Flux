import {
  List,
  PanGestureRecognizer,
  View,
  createListDataSource,
  type ListItem,
  type ListRenderers,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import bookmarkIcon from '@/assets/icons/bookmark.svg'
import starIcon from '@/assets/icons/star.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { createLayoutScheduler } from '@/hooks/useMeasuredLayout'
import { posterUrl } from '@/remote-image'
import { alphaColor, useColors } from '@/theme'
import { watchMoodOption, watchStatusOption, type WatchMood, type WatchStatus } from '@/watchlist'

const STAR_SIZE = 18
const RELEASE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export type CastMember = { id?: number; name: string; character: string; profile: string | null }

export function formatReleaseDate(releaseDate?: string, year?: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(releaseDate ?? '')
  if (match) {
    const parsedYear = Number(match[1])
    const month = RELEASE_MONTHS[Number(match[2]) - 1]
    const day = Number(match[3])
    if (month && day > 0) return `${month} ${day}, ${parsedYear}`
  }
  return year && year > 0 ? String(year) : ''
}

export function formatPersonDate(value: string) {
  return formatReleaseDate(value) || value
}

export function WatchlistPill({
  status,
  mood,
  onPress,
}: {
  status: WatchStatus | null
  mood: WatchMood | null
  onPress: () => void
}) {
  const colors = useColors()
  const option = status ? watchStatusOption(status) : null
  const moodOption = mood ? watchMoodOption(mood) : null

  if (!option || !moodOption) {
    return (
      <Pressable
        onPress={onPress}
        haptic="light"
        pressScale={0.97}
        layout={{
          minHeight: 46,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: 20,
        }}
        style={{ background: option ? colors.brand : colors.tonal, cornerRadius: 999 }}
      >
        <Icon source={option ? option.icon : bookmarkIcon} size={17} color={option ? colors.onBrand : colors.ink} />
        <Text weight="bold" fontSize={14.5} color={option ? colors.onBrand : colors.ink} numberOfLines={1}>
          {option ? option.label : 'Add to Watchlist'}
        </Text>
      </Pressable>
    )
  }

  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      pressScale={0.97}
      layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, overflow: 'hidden' }}
      style={{ cornerRadius: 999 }}
    >
      <View
        layout={{
          minHeight: 46,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingLeft: 18,
          paddingRight: 14,
        }}
        style={{ background: colors.brand, cornerRadius: 8 }}
      >
        <Icon source={option.icon} size={17} color={colors.onBrand} />
        <Text weight="bold" fontSize={14.5} color={colors.onBrand} numberOfLines={1}>
          {option.label}
        </Text>
      </View>
      <View
        layout={{
          minHeight: 46,
          alignItems: 'center',
          justifyContent: 'center',
          paddingLeft: 12,
          paddingRight: 16,
        }}
        style={{ background: colors.tonal, cornerRadius: 8 }}
      >
        <Icon source={moodOption.icon} size={18} color={colors.ink} />
      </View>
    </Pressable>
  )
}

export function StarRating({ rating }: { rating: number }) {
  const colors = useColors()
  const score = Math.max(0, Math.min(5, rating / 2))
  const totalWidth = STAR_SIZE * 5
  return (
    <View layout={{ width: totalWidth, height: STAR_SIZE, overflow: 'hidden' }}>
      <View layout={{ flexDirection: 'row' }}>
        {[0, 1, 2, 3, 4].map((index) => (
          <Icon key={index} source={starIcon} size={STAR_SIZE} color={alphaColor(colors.ink, 0.22)} />
        ))}
      </View>
      <View layout={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: (score / 5) * totalWidth, overflow: 'hidden' }}>
        <View layout={{ width: totalWidth, flexDirection: 'row' }}>
          {[0, 1, 2, 3, 4].map((index) => (
            <Icon key={index} source={starIcon} size={STAR_SIZE} color={colors.ink} />
          ))}
        </View>
      </View>
    </View>
  )
}

type CastCellTypes = {
  person: { member: CastMember; onPress: () => void }
}

const castRenderers: ListRenderers<CastCellTypes> = {
  person: ({ item }) => <CastCard member={item.data.member} onPress={item.data.onPress} />,
}

function createCastDataSource() {
  return createListDataSource<CastCellTypes>({
    isContentEqualByType: {
      person: (a, b) =>
        a.data.member.name === b.data.member.name &&
        a.data.member.character === b.data.member.character &&
        a.data.member.profile === b.data.member.profile,
    },
  })
}

export function CastCard({ member, onPress }: { member: CastMember; onPress: () => void }) {
  const colors = useColors()
  const initials = member.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)

  return (
    <View layout={{ paddingRight: 12 }}>
      <Pressable onPress={onPress} pressScale={0.96} layout={{ width: 100, gap: 6 }}>
        <View
          layout={{
            width: 100,
            height: 150,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 0.5,
          }}
          style={{
            background: alphaColor(colors.ink, 0.14),
            borderColor: alphaColor(colors.ink, 0.18),
            cornerRadius: 12,
          }}
        >
          {member.profile ? (
            <ArtworkImage
              url={posterUrl(member.profile, 'w185')}
              recyclingKey={`cast:${member.name}:${member.profile}`}
              fallback={<Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>}
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>
          )}
        </View>
        <View layout={{ gap: 2 }}>
          <Text weight="bold" fontSize={12.5} lineHeight={16} numberOfLines={2} color={colors.ink}>
            {member.name}
          </Text>
          {member.character ? (
            <Text weight="regular" fontSize={11} lineHeight={14} numberOfLines={1} color={colors.muted}>
              {member.character}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  )
}

export function CastRow({
  people,
  onSelect,
  onHorizontalScroll,
}: {
  people: CastMember[]
  onSelect: (person: CastMember) => void
  onHorizontalScroll: () => void
}) {
  const colors = useColors()
  const [source] = useState(createCastDataSource)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onHorizontalScrollRef = useRef(onHorizontalScroll)
  onHorizontalScrollRef.current = onHorizontalScroll

  const guardGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      const t = recognizer.translation(view)
      const v = recognizer.velocity(view)
      if (Math.abs(t.x) > Math.abs(t.y) || Math.abs(v.x) > Math.abs(v.y)) {
        onHorizontalScrollRef.current()
      }
      return false
    }
    return [pan]
  }, [])

  useEffect(() => () => {
    for (const gesture of guardGestures) gesture.dispose()
  }, [guardGestures])

  const items = useMemo<ListItem<CastCellTypes>[]>(
    () =>
      people.slice(0, 16).map((member, index) => ({
        key: `${member.name}-${index}`,
        type: 'person',
        data: { member, onPress: () => onSelectRef.current(member) },
      })),
    [people],
  )

  useEffect(() => {
    source.replaceData(items)
  }, [items, source])

  useEffect(() => () => source.release(), [source])

  return (
    <View layout={{ gap: 12 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 }}>
        <Text weight="bold" fontSize={18} color={colors.ink}>Cast & Crew</Text>
        <Text weight="medium" fontSize={12} color={colors.muted}>{`${people.length}`}</Text>
      </View>
      <View gestureRecognizers={guardGestures}>
        <List
          horizontal
          layout={{ height: 214, flex: 0 }}
          estimatedItemSize={112}
          dataSource={source}
          renderers={castRenderers}
          contentPadding={{ left: 20, right: 20 }}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </View>
  )
}

export function OverviewBlock({
  overview,
  expanded,
  overflows,
  onOverflowsChange,
  onToggle,
}: {
  overview: string
  expanded: boolean
  overflows: boolean
  onOverflowsChange: (next: boolean) => void
  onToggle: () => void
}) {
  const colors = useColors()
  const clampedRef = useRef<ViewRef>(null)
  const fullRef = useRef<ViewRef>(null)

  useLayoutEffect(() => {
    if (!overview) {
      if (overflows) onOverflowsChange(false)
      return
    }
    const scheduler = createLayoutScheduler(8)
    scheduler.run(() => {
      const clamped = clampedRef.current?.getFrame()
      const full = fullRef.current?.getFrame()
      if (!clamped || !full || clamped.width <= 0 || clamped.height <= 0 || full.height <= 0) {
        return false
      }
      if (!expanded) {
        const next = full.height > clamped.height + 1
        if (next !== overflows) onOverflowsChange(next)
      }
      return true
    })
    return scheduler.dispose
  }, [overview, expanded, overflows, onOverflowsChange])

  return (
    <View layout={{ gap: 8 }}>
      <View>
        <View ref={clampedRef}>
          <Text
            weight="regular"
            fontSize={14}
            lineHeight={22}
            textAlign="center"
            numberOfLines={expanded ? 0 : 4}
            color={alphaColor(colors.ink, 0.8)}
          >
            {overview || 'No synopsis is available.'}
          </Text>
        </View>
        {overview ? (
          <View
            ref={fullRef}
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', top: 0, left: 0, right: 0 }}
            style={{ opacity: 0 }}
          >
            <Text
              weight="regular"
              fontSize={14}
              lineHeight={22}
              textAlign="center"
              numberOfLines={0}
              color={alphaColor(colors.ink, 0.8)}
            >
              {overview}
            </Text>
          </View>
        ) : null}
      </View>
      {overflows ? (
        <Pressable onPress={onToggle} layout={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <Text weight="bold" fontSize={13} color={colors.brand}>{expanded ? 'Less Details' : 'More Details'}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

export function MenuRow({
  label,
  icon,
  background,
  onPress,
}: {
  label: string
  icon: Parameters<typeof Icon>[0]['source']
  background?: string
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      pressScale={0.985}
      layout={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 }}
      style={{ background: background ?? colors.elevated, cornerRadius: 6 }}
    >
      <Icon source={icon} size={18} color={colors.ink} />
      <Text weight="medium" fontSize={14} color={colors.ink} layout={{ flex: 1 }} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}
