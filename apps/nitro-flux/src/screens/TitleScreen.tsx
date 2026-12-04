import { Linking } from 'nitro-ui-core'
import { Image, ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useState } from 'react'
import checkIcon from '../assets/icons/check.svg'
import chevronLeft from '../assets/icons/chevron-left.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import downloadIcon from '../assets/icons/download.svg'
import filmIcon from '../assets/icons/film.svg'
import moreIcon from '../assets/icons/more.svg'
import minusIcon from '../assets/icons/minus.svg'
import playIcon from '../assets/icons/play.svg'
import plusIcon from '../assets/icons/plus.svg'
import starIcon from '../assets/icons/star.svg'
import { Chip, CircleButton, PrimaryButton } from '../components/Buttons'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import { TopFade } from '../components/TopFade'
import {
  backdropPath,
  castFor,
  collectionsForTitle,
  episodeName,
  episodesFor,
  getTitle,
  logoPath,
  relatedTitles,
  stillFor,
  totalEpisodes,
  trailerKey,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { fetchOnlineRecommendations, loadOnlineSeason, loadOnlineTitle } from '../online'
import { imageLoader, posterUrl } from '../remote-image'
import { useApp } from '../state'
import { alphaColor, gradient, rgba, useColors, minutesLabel } from '../theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type Stack = StackNavigationProp<RootStackParamList>
type DetailTab = 'episodes' | 'more' | 'details'

export function TitleScreen({ route }: { route: { params: { id: string } } }) {
  const [title, setTitle] = useState(() => getTitle(route.params.id))
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const {
    progressFor,
    setProgress,
    isWatchlisted,
    toggleWatchlist,
    isDownloaded,
    toggleDownload,
    isHidden,
    toggleHidden,
    customCollections,
  } = useApp()
  const entry = title ? progressFor(title.id) : undefined
  const [tab, setTab] = useState<DetailTab>(title?.kind === 'series' ? 'episodes' : 'more')
  const [season, setSeason] = useState(entry?.season ?? 1)
  const [expanded, setExpanded] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [watched, setWatched] = useState<string[]>([])
  const [onlineRelated, setOnlineRelated] = useState<Title[]>([])

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (current?.source !== 'online') return
    let live = true
    void loadOnlineTitle(current.id)
      .then((next) => {
        if (live && next) setTitle({ ...next })
      })
      .catch(() => {})
    return () => { live = false }
  }, [route.params.id])

  useEffect(() => {
    if (!title || title.source !== 'online' || title.kind !== 'series') return
    if (title.onlineSeasonsLoaded?.includes(season)) return
    let live = true
    void loadOnlineSeason(title, season)
      .then(() => {
        const next = getTitle(title.id)
        if (live && next) setTitle({ ...next })
      })
      .catch(() => {})
    return () => { live = false }
  }, [title, season])

  useEffect(() => {
    if (!title || title.source !== 'online') return
    let live = true
    void fetchOnlineRecommendations(title)
      .then((items) => {
        if (live) setOnlineRelated(items)
      })
      .catch(() => {})
    return () => { live = false }
  }, [title?.id])

  const related = useMemo(
    () => (title?.source === 'online' && onlineRelated.length ? onlineRelated : title ? relatedTitles(title, 12) : []),
    [title, onlineRelated],
  )
  const collection = title ? collectionsForTitle(title.id)[0] : undefined
  const episodes = useMemo(() => title && title.kind === 'series' ? episodesFor(title, season) : [], [title, season])
  const watchlisted = title ? isWatchlisted(title.id) : false
  const downloaded = title ? isDownloaded(title.id) : false
  const cast = title ? castFor(title.id) : []

  if (!title) {
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 20 }}>
          <CircleButton icon={chevronLeft} onPress={() => navigation.goBack()} />
        </View>
        <EmptyState title="Title not found" message="This title is no longer part of your library." />
      </View>
    )
  }

  const playEpisode = (seasonNumber: number, episodeNumber: number) => {
    navigation.push('Player', { id: title.id, season: seasonNumber, episode: episodeNumber })
  }

  const play = () => {
    if (title.kind === 'series') {
      const nextSeason = entry?.season ?? season
      const nextEpisode = entry?.episode ?? 1
      playEpisode(nextSeason, nextEpisode)
    } else {
      navigation.push('Player', { id: title.id })
    }
  }

  const resumeLabel = entry && entry.position / entry.duration < 0.95
    ? `${Math.max(1, Math.ceil((entry.duration - entry.position) / 60))} min left`
    : title.kind === 'series' ? 'Start watching' : 'Play'

  const facts = [
    title.year ? String(title.year) : '',
    title.certification,
    title.kind === 'series'
      ? (title.seasons?.length ? `${title.seasons.length} ${title.seasons.length === 1 ? 'Season' : 'Seasons'}` : '')
      : (title.runtime ? `${title.runtime}min` : ''),
  ].filter(Boolean)
  const genres = title.genres.slice(0, 3)
  const score = Math.max(0, Math.min(5, title.rating / 2))
  const heroFade = Array.from({ length: 24 }, (_, index) => {
    const t = index / 23
    let alpha = 0
    if (t >= 1) alpha = 1
    else if (t > 0.52) {
      const x = (t - 0.52) / 0.48
      alpha = x * x * (3 - 2 * x)
    }
    return rgba(colors.canvas, alpha)
  })
  const art = title.backdropPath ?? backdropPath(title.id) ?? title.posterPath
  const logo = title.logoPath ?? logoPath(title.id)
  const trailer = title.trailer ?? trailerKey(title.id)
  const openTrailer = () => {
    setMenuOpen(false)
    const url = trailer
      ? `https://www.youtube.com/watch?v=${trailer}`
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title.name} ${title.year} trailer`)}`
    void Linking.openURL(url).catch(() => {})
  }
  const markEpisode = (episode: { id: string; season: number; episode: number }) => {
    const isWatched = watched.includes(episode.id)
    if (isWatched) {
      setWatched((current) => current.filter((id) => id !== episode.id))
      return
    }
    setWatched((current) => [...current, episode.id])
    setProgress(title.id, {
      position: title.runtime * 60,
      duration: title.runtime * 60,
      season: episode.season,
      episode: episode.episode,
    })
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TopFade />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: 116 }}>
          <View layout={{ height: 440 + insets.top, overflow: 'hidden' }} style={{ background: colors.surface }}>
            <Image image={imageLoader(posterUrl(art, 'w780'))} resizeMode="cover" layout={fill} />
            <View layout={fill} style={{ background: gradient(heroFade) }} />
            <View
              layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 90 }}
              style={{ background: gradient([rgba(colors.canvas, 0.86), rgba(colors.canvas, 0)]) }}
            />
            <View layout={{ position: 'absolute', bottom: 28, left: 20, right: 20, alignItems: 'center' }}>
              {logo ? (
                <View layout={{ width: '78%', maxWidth: 520, height: 92 }}>
                  <Image image={imageLoader(posterUrl(logo, 'w500'))} resizeMode="contain" layout={fill} />
                </View>
              ) : (
                <Text weight="black" fontSize={34} lineHeight={40} textAlign="center" numberOfLines={2} color={colors.ink}>{title.name}</Text>
              )}
            </View>
          </View>

          <View layout={{ paddingHorizontal: 20, gap: 18, paddingTop: 16 }}>
            <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {facts.map((fact) => (
                <FactChip key={fact} label={fact} />
              ))}
              {genres.length ? (
                <View
                  layout={{ minHeight: 28, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }}
                  style={{ background: alphaColor(colors.ink, 0.10), cornerRadius: 999 }}
                >
                  {genres.map((genre, index) => (
                    <View key={genre} layout={{ flexDirection: 'row', alignItems: 'center' }}>
                      {index > 0 ? (
                        <View layout={{ width: 1, height: 12, marginHorizontal: 10 }} style={{ background: alphaColor(colors.ink, 0.28) }} />
                      ) : null}
                      <Text weight="medium" fontSize={12} color={colors.ink}>{genre}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
              <View layout={{ width: 105, height: 21 }}>
                <View layout={{ flexDirection: 'row' }}>
                  {Array.from({ length: 5 }, (_, index) => (
                    <Icon key={index} source={starIcon} size={21} color={alphaColor(colors.ink, 0.22)} />
                  ))}
                </View>
                <View layout={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${(score / 5) * 100}%`, overflow: 'hidden' }}>
                  <View layout={{ flexDirection: 'row' }}>
                    {Array.from({ length: 5 }, (_, index) => (
                      <Icon key={index} source={starIcon} size={21} color={colors.ink} />
                    ))}
                  </View>
                </View>
              </View>
              <Pressable
                onPress={() => toggleWatchlist(title.id)}
                layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1 }}
                style={{
                  background: watchlisted ? colors.brand : colors.elevated,
                  borderColor: watchlisted ? colors.brand : 'transparent',
                  cornerRadius: 999,
                }}
              >
                <Icon
                  source={watchlisted ? minusIcon : plusIcon}
                  size={17}
                  color={watchlisted ? colors.onBrand : colors.ink}
                />
              </Pressable>
            </View>

            <View layout={{ gap: 8 }}>
              <Text
                weight="regular"
                fontSize={14}
                lineHeight={22}
                textAlign="center"
                numberOfLines={expanded ? 0 : 4}
                color={alphaColor(colors.ink, 0.8)}
              >
                {title.overview || 'No synopsis is available.'}
              </Text>
              {title.overview.length > 180 ? (
                <Pressable onPress={() => setExpanded((value) => !value)} layout={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
                  <Text weight="bold" fontSize={13} color={colors.brand}>{expanded ? 'Less Details' : 'More Details'}</Text>
                </Pressable>
              ) : null}
            </View>

            <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {title.kind === 'series' ? (
                <TabButton label="Episodes" active={tab === 'episodes'} onPress={() => setTab('episodes')} />
              ) : null}
              <TabButton label="More Like This" active={tab === 'more'} onPress={() => setTab('more')} />
              <TabButton label="Details" active={tab === 'details'} onPress={() => setTab('details')} />
            </View>

            {tab === 'episodes' && title.kind === 'series' ? (
              <View layout={{ gap: 16 }}>
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 2 }}>
                  {(title.seasons ?? []).map((seasonInfo) => (
                    <Chip
                      key={seasonInfo.number}
                      label={`Season ${seasonInfo.number}`}
                      selected={season === seasonInfo.number}
                      onPress={() => setSeason(seasonInfo.number)}
                    />
                  ))}
                </View>
                <View layout={{ gap: 14 }}>
                  {episodes.map((episode) => {
                    const current = entry?.season === episode.season && entry?.episode === episode.episode
                    const progressValue = current && entry ? entry.position / entry.duration : 0
                    const beforeCurrent = entry?.season === episode.season && entry.episode != null && episode.episode < entry.episode
                    const isWatched = beforeCurrent || watched.includes(episode.id) || (current ? progressValue > 0.95 : false)
                    return (
                      <View key={episode.id} layout={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <Pressable
                          onPress={() => playEpisode(episode.season, episode.episode)}
                          layout={{ flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center' }}
                          pressScale={0.98}
                        >
                          <View layout={{ width: 136, height: 76, overflow: 'hidden' }} style={{ cornerRadius: 8, background: colors.surface }}>
                            <Image image={imageLoader(posterUrl(stillFor(title.id, episode.season, episode.episode) ?? episode.stillPath, 'w300'))} resizeMode="cover" layout={fill} />
                            <View layout={fill} style={{ background: 'rgba(0,0,0,0.18)' }} />
                            <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
                              <View layout={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }} style={{ background: 'rgba(0,0,0,0.56)', cornerRadius: 999 }}>
                                <Icon source={playIcon} size={14} color="#FFFFFF" />
                              </View>
                            </View>
                            {progressValue > 0 ? (
                              <View layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 }} style={{ background: 'rgba(0,0,0,0.5)' }}>
                                <View layout={{ height: 4, width: `${progressValue * 100}%` }} style={{ background: colors.brand }} />
                              </View>
                            ) : null}
                          </View>
                          <View layout={{ flex: 1, gap: 4 }}>
                            <Text weight="bold" fontSize={13} lineHeight={17} numberOfLines={1} color={colors.ink}>{episode.name}</Text>
                            <Text weight="medium" fontSize={11} color={colors.muted}>{`S${episode.season} · E${episode.episode} · ${minutesLabel(episode.runtime)}`}</Text>
                            <Text weight="regular" fontSize={12} lineHeight={17} numberOfLines={2} color={colors.muted}>{episode.overview}</Text>
                          </View>
                        </Pressable>
                        <Pressable
                          onPress={() => markEpisode(episode)}
                          layout={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}
                          style={{ background: isWatched ? colors.brand : colors.surface, cornerRadius: 999 }}
                        >
                          {isWatched ? <Icon source={checkIcon} size={15} color={colors.onBrand} /> : null}
                        </Pressable>
                      </View>
                    )
                  })}
                </View>
              </View>
            ) : null}

            {tab === 'more' ? (
              <View layout={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
                {related.map((item) => (
                  <GridCard key={item.id} title={item} onPress={() => navigation.push('Title', { id: item.id })} />
                ))}
              </View>
            ) : null}

            {tab === 'details' ? (
              <View layout={{ gap: 18 }}>
                <View layout={{ gap: 10 }}>
                  <Fact label="Director" value={title.director} />
                  <Fact label="Genres" value={title.genres.join(', ')} />
                  <Fact label="Runtime" value={title.kind === 'series' ? `${title.runtime} min episodes` : minutesLabel(title.runtime)} />
                  <Fact label="Country" value={title.country} />
                  {title.kind === 'series' ? <Fact label="Episodes" value={`${totalEpisodes(title)} across ${title.seasons?.length ?? 0} seasons`} /> : null}
                </View>
                <View layout={{ gap: 10 }}>
                  <Text weight="bold" fontSize={15} color={colors.ink}>Cast</Text>
                  {(cast.length ? cast : title.cast.map((name) => ({ name, character: '', profile: null }))).slice(0, 12).map((person) => (
                    <View key={person.name} layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View layout={{ width: 38, height: 38, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.surface, cornerRadius: 999 }}>
                        {person.profile ? (
                          <Image image={imageLoader(posterUrl(person.profile, 'w185'))} resizeMode="cover" layout={fill} />
                        ) : (
                          <Text weight="bold" fontSize={12} color={colors.muted}>{person.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</Text>
                        )}
                      </View>
                      <View layout={{ flex: 1, gap: 1 }}>
                        <Text weight="medium" fontSize={13} color={colors.ink}>{person.name}</Text>
                        {person.character ? <Text weight="regular" fontSize={11} color={colors.muted}>{person.character}</Text> : null}
                      </View>
                    </View>
                  ))}
                </View>
                {collection ? (
                  <Pressable
                    onPress={() => navigation.push('Collection', { id: collection.id })}
                    layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
                    style={{ background: colors.surface, cornerRadius: 16 }}
                  >
                    <View layout={{ flex: 1, gap: 2 }}>
                      <Text weight="bold" fontSize={14} color={colors.ink}>{collection.name}</Text>
                      <Text weight="regular" fontSize={12} color={colors.muted}>{`${collection.titleIds.length} titles in this collection`}</Text>
                    </View>
                    <Icon source={chevronRight} size={18} color={colors.muted} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </ScrollViewContent>
      </ScrollView>

      <View
        layout={{ position: 'absolute', top: insets.top + 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' }}
      >
        <CircleButton
          icon={chevronLeft}
          onPress={() => navigation.goBack()}
          size={44}
          iconSize={22}
          background={alphaColor(colors.surface, 0.9)}
          color={colors.ink}
          border={alphaColor(colors.ink, 0.15)}
        />
        <CircleButton
          icon={moreIcon}
          onPress={() => setMenuOpen((value) => !value)}
          size={44}
          iconSize={20}
          background={alphaColor(colors.surface, 0.9)}
          color={colors.ink}
          border={alphaColor(colors.ink, 0.15)}
        />
      </View>

      {menuOpen ? (
        <View layout={fill}>
          <Pressable onPress={() => setMenuOpen(false)} layout={fill} />
          <View
            layout={{ position: 'absolute', top: insets.top + 56, right: 16, width: 228, paddingVertical: 6 }}
            style={{ background: colors.elevated, cornerRadius: 14 }}
          >
            <MenuRow label="Watch trailer" onPress={openTrailer} />
            <MenuRow label={watchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'} onPress={() => { toggleWatchlist(title.id); setMenuOpen(false) }} />
            <MenuRow
              label="Add to collection"
              onPress={() => {
                setMenuOpen(false)
                if (customCollections.length) {
                  navigation.navigate('CustomCollection', { add: title.id })
                } else {
                  navigation.navigate('CustomCollection', { create: true, add: title.id })
                }
              }}
            />
            <MenuRow label={downloaded ? 'Remove download' : 'Download'} onPress={() => { toggleDownload(title.id); setMenuOpen(false) }} />
            <MenuRow
              label={isHidden(title.id) ? 'Unhide title' : 'Hide title'}
              onPress={() => {
                const hiding = !isHidden(title.id)
                toggleHidden(title.id)
                setMenuOpen(false)
                if (hiding) navigation.goBack()
              }}
            />
          </View>
        </View>
      ) : null}

      <View
        layout={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 14),
          flexDirection: 'row',
          gap: 10,
          borderWidth: 0.5,
        }}
        style={{ background: colors.canvas, borderColor: colors.line }}
      >
        <View layout={{ flex: 1 }}>
          <PrimaryButton label={resumeLabel} onPress={play} icon={playIcon} />
        </View>
        <CircleButton
          icon={filmIcon}
          onPress={openTrailer}
          size={52}
          iconSize={21}
          background={colors.surface}
          color={colors.ink}
        />
        <CircleButton
          icon={downloaded ? checkIcon : downloadIcon}
          onPress={() => toggleDownload(title.id)}
          size={52}
          iconSize={21}
          background={downloaded ? colors.brand : colors.surface}
          color={downloaded ? colors.onBrand : colors.ink}
        />
      </View>
    </View>
  )
}

function FactChip({ label }: { label: string }) {
  const colors = useColors()
  return (
    <View
      layout={{ minHeight: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }}
      style={{ background: alphaColor(colors.ink, 0.10), cornerRadius: 999 }}
    >
      <Text weight="medium" fontSize={12} color={colors.ink}>{label}</Text>
    </View>
  )
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      layout={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}
      style={{ background: active ? colors.brand : colors.elevated, cornerRadius: 999 }}
    >
      <Text weight="medium" fontSize={14} color={active ? colors.onBrand : colors.ink} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  const colors = useColors()
  return (
    <View layout={{ flexDirection: 'row', gap: 12 }}>
      <Text weight="medium" fontSize={12} color={colors.muted} layout={{ width: 84 }}>{label}</Text>
      <Text weight="regular" fontSize={13} color={colors.ink} layout={{ flex: 1 }}>{value}</Text>
    </View>
  )
}

function MenuRow({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable onPress={onPress} layout={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 }}>
      <Text weight="medium" fontSize={14} color={colors.ink}>{label}</Text>
    </Pressable>
  )
}
