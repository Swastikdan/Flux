import { View } from 'nitro-ui-renderer'
import chevronRight from '@/assets/icons/chevron-right.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import { Icon } from '@/components/Icon'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { SettingsGroup } from '@/components/Settings'
import { SkeletonBlock } from '@/components/Skeleton'
import { Text } from '@/components/Text'
import { formatPersonDate, type CastMember } from '@/components/title/TitleMetaWidgets'
import type { Title } from '@/data/catalog'
import type { PersonDetails } from '@/online'
import { posterUrl } from '@/remote-image'
import { useApp } from '@/state'
import { alphaColor, useColors } from '@/theme'
import { watchStatusOption } from '@/watchlist'

export function PersonDetailSheet({
  person,
  details,
  loading,
  bioExpanded,
  onToggleBio,
  matches,
  credits,
  online,
  canOpenOnline,
  onOpenTitle,
}: {
  person: CastMember
  details: PersonDetails | null
  loading: boolean
  bioExpanded: boolean
  onToggleBio: () => void
  matches: Title[]
  credits: Array<{ title: Title; role: string; popularity: number; inLibrary: boolean }>
  online: boolean
  canOpenOnline: boolean
  onOpenTitle: (item: Title) => void
}) {
  const colors = useColors()
  const { watchStatusFor } = useApp()
  const renderWatchPill = (titleId: string) => {
    const status = watchStatusFor(titleId)
    if (!status) return null
    const option = watchStatusOption(status)
    return (
      <View
        layout={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}
        style={{ background: colors.tonal, cornerRadius: 999 }}
      >
        <Icon source={option.icon} size={11} color={colors.ink} />
        <Text weight="bold" fontSize={10.5} color={colors.ink} numberOfLines={1}>{option.label}</Text>
      </View>
    )
  }

  const profile = details?.profilePath ?? person.profile
  const initials = person.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)
  const bio = details?.biography ?? ''
  const longBio = bio.length > 220
  const metaLines = [
    person.character ? `As ${person.character}` : '',
    details?.knownFor ? details.knownFor : '',
    details?.birthday
      ? `Born ${formatPersonDate(details.birthday)}${details.placeOfBirth ? ` · ${details.placeOfBirth}` : ''}`
      : details?.placeOfBirth ?? '',
  ].filter(Boolean)

  return (
    <View layout={{ paddingHorizontal: 8, gap: 16 }}>
      <View layout={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <View
          layout={{ width: 72, height: 104, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
          style={{ background: colors.surface, cornerRadius: 12 }}
        >
          {profile ? (
            <ArtworkImage
              url={posterUrl(profile, 'w185')}
              recyclingKey={`person:${details?.id ?? person.name}:${profile}`}
              fallback={<Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>}
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>{initials || '?'}</Text>
          )}
        </View>
        <View layout={{ flex: 1, gap: 4 }}>
          {metaLines.map((line, index) => (
            <Text
              key={`${index}-${line}`}
              weight={index === 0 && person.character ? 'bold' : 'regular'}
              fontSize={index === 0 ? 14 : 12.5}
              lineHeight={18}
              color={index === 0 ? colors.ink : colors.muted}
            >
              {line}
            </Text>
          ))}
          {!metaLines.length && !loading ? (
            <Text weight="regular" fontSize={13} color={colors.muted}>Cast & crew details</Text>
          ) : null}
        </View>
      </View>

      {loading && !details ? (
        <View layout={{ gap: 8 }}>
          <SkeletonBlock width="100%" height={13} radius={4} />
          <SkeletonBlock width="92%" height={13} radius={4} />
          <SkeletonBlock width="68%" height={13} radius={4} />
        </View>
      ) : bio ? (
        <View layout={{ gap: 4 }}>
          <Text weight="regular" fontSize={13} lineHeight={20} numberOfLines={bioExpanded ? 0 : 4} color={alphaColor(colors.ink, 0.84)}>
            {bio}
          </Text>
          {longBio ? (
            <Pressable onPress={onToggleBio} haptic="selection" layout={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
              <Text weight="bold" fontSize={12.5} color={colors.brand}>{bioExpanded ? 'Less' : 'Read more'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : !online && !matches.length ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          Connect to the internet to load biography and full filmography from TMDB.
        </Text>
      ) : null}

      {matches.length > 0 ? (
        <View layout={{ gap: 8 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>In your library</Text>
          <SettingsGroup>
            {matches.slice(0, 8).map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onOpenTitle(item)}
                haptic="light"
                layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, minHeight: 68 }}
                style={{ background: colors.elevated, cornerRadius: 6 }}
              >
                <Poster title={item} width={40} aspectRatio={2 / 3} radius={8} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{item.name}</Text>
                  <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
                    {[item.year ? String(item.year) : '', item.kind === 'series' ? 'TV Show' : 'Movie'].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {renderWatchPill(item.id)}
                <Icon source={chevronRight} size={18} color={colors.muted} />
              </Pressable>
            ))}
          </SettingsGroup>
        </View>
      ) : null}

      {credits.length > 0 ? (
        <View layout={{ gap: 8 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>
            {canOpenOnline ? 'Known for' : 'Known credits (not in local library)'}
          </Text>
          <SettingsGroup>
            {credits.slice(0, 14).map((credit) => {
              const interactive = canOpenOnline || credit.inLibrary
              const subtitle = [
                credit.title.year ? String(credit.title.year) : '',
                credit.title.kind === 'series' ? 'TV Show' : 'Movie',
                credit.role ? credit.role : '',
              ].filter(Boolean).join(' · ')
              return (
                <Pressable
                  key={credit.title.id}
                  onPress={interactive ? () => onOpenTitle(credit.title) : undefined}
                  disabled={!interactive}
                  haptic="light"
                  layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, minHeight: 68 }}
                  style={{ background: colors.elevated, cornerRadius: 6, opacity: interactive ? 1 : 0.72 }}
                >
                  <Poster title={credit.title} width={40} aspectRatio={2 / 3} radius={8} />
                  <View layout={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{credit.title.name}</Text>
                    <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>{subtitle}</Text>
                  </View>
                  {renderWatchPill(credit.title.id)}
                  {interactive ? <Icon source={chevronRight} size={18} color={colors.muted} /> : null}
                </Pressable>
              )
            })}
          </SettingsGroup>
        </View>
      ) : !loading && matches.length === 0 && !bio ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          No additional filmography details found for this person.
        </Text>
      ) : null}
    </View>
  )
}
