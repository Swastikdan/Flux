import { Linking } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets, type ViewRef } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import arrowUpDownIcon from '../assets/icons/arrow-up-down.svg'
import checkIcon from '../assets/icons/check.svg'
import chevronDownIcon from '../assets/icons/chevron-down.svg'
import eyeIcon from '../assets/icons/eye.svg'
import eyeOffIcon from '../assets/icons/eye-off.svg'
import chevronLeft from '../assets/icons/chevron-left.svg'
import chevronRight from '../assets/icons/chevron-right.svg'
import closeIcon from '../assets/icons/close.svg'
import filmIcon from '../assets/icons/film.svg'
import globeIcon from '../assets/icons/globe.svg'
import moreIcon from '../assets/icons/more.svg'
import minusIcon from '../assets/icons/minus.svg'
import playIcon from '../assets/icons/play.svg'
import starIcon from '../assets/icons/star.svg'
import plusIcon from '../assets/icons/plus.svg'
import { CircleButton, PrimaryButton } from '../components/Buttons'
import { EmptyState } from '../components/EmptyState'
import { anchorOf, FloatingMenu, FloatingMenuItem, type MenuAnchor } from '../components/FloatingMenu'
import { ArtworkImage, TitleLogo } from '../components/ArtworkImage'
import { Icon } from '../components/Icon'
import { GridCard } from '../components/MediaCard'
import { SkeletonBlock } from '../components/Skeleton'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import { TopFade } from '../components/TopFade'
import {
  episodeName,
  episodesFor,
  getTitle,
  relatedTitles,
  totalEpisodes,
  type Title,
} from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { fetchOnlineRecommendations, loadOnlineSeason, loadOnlineTitle, parseOnlineId } from '../online'
import { loadServerDetail } from '../server/catalog'
import { artworkColor, mixHex, posterUrl } from '../remote-image'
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
    isHidden,
    toggleHidden,
    isFamilyAllowed,
    customCollections,
    serverSession,
    libraryTitles,
  } = useApp()
  const entry = title ? progressFor(title.id) : undefined
  const [tab, setTab] = useState<DetailTab>(title?.kind === 'series' ? 'episodes' : 'more')
  const [season, setSeason] = useState(entry?.season ?? 1)
  const [expanded, setExpanded] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [watched, setWatched] = useState<string[]>([])
  const [episodeSort, setEpisodeSort] = useState<'oldest' | 'newest'>('oldest')
  const [seasonMenu, setSeasonMenu] = useState<{ kind: 'season' | 'sort' | 'actions'; anchor: MenuAnchor } | null>(null)
  const seasonTrigger = useRef<ViewRef>(null)
  const sortTrigger = useRef<ViewRef>(null)
  const actionsTrigger = useRef<ViewRef>(null)
  const [selecting, setSelecting] = useState(false)
  const [selectedEpisodes, setSelectedEpisodes] = useState<string[]>([])
  const [onlineRelated, setOnlineRelated] = useState<Title[] | null>(null)
  const [seasonFailure, setSeasonFailure] = useState<number | null>(null)
  const [seasonRetry, setSeasonRetry] = useState(0)
  const [titleLoading, setTitleLoading] = useState(() => !title && Boolean(parseOnlineId(route.params.id)))
  const [detailsLoading, setDetailsLoading] = useState(() =>
    Boolean(title && (title.source === 'online' || title.source === 'server')),
  )
  const [ambient, setAmbient] = useState<string | null>(null)

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (!parseOnlineId(route.params.id)) return
    let live = true
    void loadOnlineTitle(route.params.id)
      .then((next) => {
        if (live && next) {
          setTitle({ ...next })
          if (!current) setTab(next.kind === 'series' ? 'episodes' : 'more')
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) {
          setTitleLoading(false)
          setDetailsLoading(false)
        }
      })
    return () => { live = false }
  }, [route.params.id])

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (!current || current.source !== 'server' || !serverSession) {
      setDetailsLoading(false)
      return
    }
    let live = true
    void loadServerDetail(serverSession, current)
      .then((next) => {
        if (live) setTitle({ ...next })
      })
      .catch(() => {})
      .finally(() => { if (live) setDetailsLoading(false) })
    return () => { live = false }
  }, [route.params.id, serverSession])

  useEffect(() => {
    if (!title || title.source !== 'online' || title.kind !== 'series') return
    if (title.onlineSeasonsLoaded?.includes(season)) return
    setSeasonFailure(null)
    let live = true
    void loadOnlineSeason(title, season)
      .then(() => {
        const next = getTitle(title.id)
        if (live && next) setTitle({ ...next })
      })
      .catch(() => { if (live) setSeasonFailure(season) })
    return () => { live = false }
  }, [title?.id, title?.onlineSeasonsLoaded, season, seasonRetry])

  useEffect(() => {
    if (!title || title.source !== 'online') return
    let live = true
    void fetchOnlineRecommendations(title)
      .then((items) => {
        if (live) setOnlineRelated(items)
      })
      .catch(() => { if (live) setOnlineRelated([]) })
    return () => { live = false }
  }, [title?.id])

  const ambientPath = title?.backdropPath || title?.posterPath
  useEffect(() => {
    if (!ambientPath) {
      setAmbient(null)
      return
    }
    let live = true
    void artworkColor(posterUrl(ambientPath)).then((color) => {
      if (live) setAmbient(color)
    })
    return () => { live = false }
  }, [ambientPath])

  const pageTint = ambient ? mixHex(ambient, colors.canvas, 0.80) : colors.canvas
  const related = useMemo(
    () => (title?.source === 'online' && onlineRelated?.length ? onlineRelated : title ? relatedTitles(title, libraryTitles) : []),
    [title, onlineRelated, libraryTitles],
  )

  const isEpisodeWatched = (episodeId: string, seasonNumber: number, episodeNumber: number) => {
    const current = entry?.season === seasonNumber && entry?.episode === episodeNumber
    const progressValue = current && entry ? entry.position / entry.duration : 0
    const beforeCurrent = entry?.season === seasonNumber && entry.episode != null && episodeNumber < entry.episode
    return beforeCurrent || watched.includes(episodeId) || (current ? progressValue > 0.95 : false)
  }

  const episodes = useMemo(() => title && title.kind === 'series' ? episodesFor(title, season) : [], [title, season])

  const visibleEpisodes = useMemo(
    () => (episodeSort === 'newest' ? [...episodes].reverse() : episodes),
    [episodes, episodeSort],
  )
  const seasonWatched = episodes.length > 0 && episodes.every((episode) => isEpisodeWatched(episode.id, episode.season, episode.episode))
  const seasonOptions = title?.seasons ?? []
  const activeSeason = seasonOptions.find((entry) => entry.number === season) ?? seasonOptions[0]
  const openSeasonMenu = (kind: 'season' | 'sort' | 'actions', node: ViewRef | null) => {
    const anchor = anchorOf(node)
    if (anchor) setSeasonMenu({ kind, anchor })
  }
  const toggleSeasonWatched = () => {
    const ids = episodes.map((episode) => episode.id)
    setWatched((current) => seasonWatched
      ? current.filter((id) => !ids.includes(id))
      : [...new Set([...current, ...ids])])
    setSeasonMenu(null)
  }
  const collection = title ? customCollections.find((entry) => entry.titleIds.includes(title.id)) : undefined
  const watchlisted = title ? isWatchlisted(title.id) : false
  const cast = title?.castArtwork ?? []
  const blockedMessage = title
    ? !isFamilyAllowed(title)
      ? 'Kids & Family mode restricts this title. Change the mode in Settings → Kids & family.'
      : isHidden(title.id)
        ? 'This title is hidden. Restore it from Settings → Hidden titles.'
        : null
    : null

  if (!title) {
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 20 }}>
          <CircleButton icon={chevronLeft} onPress={() => navigation.goBack()} />
        </View>
        {titleLoading ? (
          <View layout={{ alignItems: 'center', gap: 20, paddingTop: 248 }}>
            <SkeletonBlock width="64%" height={42} />
            <SkeletonBlock width="36%" height={22} />
            <SkeletonBlock width="82%" height={65} />
          </View>
        ) : <EmptyState title="Title unavailable" />}
      </View>
    )
  }

  const resumeSeason = entry?.season ?? season
  const resumeEpisode = entry?.episode ?? episodesFor(title, resumeSeason)[0]?.episode ?? 1
  const finished = entry ? entry.position / entry.duration >= 0.95 : false
  const started = entry ? entry.position > 0 && !finished : false

  const playEpisode = (seasonNumber: number, episodeNumber: number) => {
    if (title.source === 'online') {
      navigation.push('RemotePlayer', { id: title.id, season: seasonNumber, episode: episodeNumber })
      return
    }
    navigation.push('Player', { id: title.id, season: seasonNumber, episode: episodeNumber })
  }

  const play = () => {
    if (blockedMessage) return
    if (title.kind === 'series') playEpisode(resumeSeason, resumeEpisode)
    else playEpisode(1, 1)
  }

  const playLabel = `${finished ? 'Watch again' : started ? 'Continue watching' : 'Start watching'}${title.kind === 'series' ? ` S${resumeSeason}E${resumeEpisode}` : ''}`

  const score = Math.max(0, Math.min(5, title.rating / 2))
  const facts = [
    title.year ? String(title.year) : '',
    title.certification,
    title.kind === 'series'
      ? (title.seasons?.length ? `${title.seasons.length} ${title.seasons.length === 1 ? 'Season' : 'Seasons'}` : '')
      : (title.runtime ? `${title.runtime}min` : ''),
  ].filter(Boolean)
  const genres = title.genres.slice(0, 3)
  const heroFade = Array.from({ length: 24 }, (_, index) => {
    const t = index / 23
    let alpha = 0
    if (t >= 1) alpha = 1
    else if (t > 0.52) {
      const x = (t - 0.52) / 0.48
      alpha = x * x * (3 - 2 * x)
    }
    return rgba(pageTint, alpha)
  })
  const art = title.backdropPath || title.posterPath
  const logo = title.logoPath
  const trailer = title.trailer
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
  const toggleSelected = (id: string) => {
    setSelectedEpisodes((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])
  }
  const startSelection = (id?: string) => {
    setSelecting(true)
    setSelectedEpisodes(id ? [id] : [])
  }
  const allVisibleSelected = visibleEpisodes.length > 0 && visibleEpisodes.every((episode) => selectedEpisodes.includes(episode.id))
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedEpisodes((current) => current.filter((id) => !visibleEpisodes.some((episode) => episode.id === id)))
    } else {
      setSelectedEpisodes((current) => [...new Set([...current, ...visibleEpisodes.map((episode) => episode.id)])])
    }
  }
  const finishSelected = () => {
    if (!selectedEpisodes.length) return
    setWatched((current) => [...new Set([...current, ...selectedEpisodes])])
    const last = visibleEpisodes.filter((episode) => selectedEpisodes.includes(episode.id)).at(-1)
    if (last) {
      const duration = Math.max(last.runtime, title.runtime, 1) * 60
      setProgress(title.id, {
        position: duration,
        duration,
        season: last.season,
        episode: last.episode,
      })
    }
    setSelecting(false)
    setSelectedEpisodes([])
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: pageTint }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingBottom: 116 }}>
          <View layout={{ height: 440 + insets.top, overflow: 'hidden' }} style={{ background: pageTint }}>
            {art ? (
              <ArtworkImage
                url={posterUrl(art)}
                fallback={title.posterPath ? <ArtworkImage url={posterUrl(title.posterPath)} /> : undefined}
              />
            ) : null}
            <View layout={fill} style={{ background: gradient(heroFade) }} />
            <View
              layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 90 }}
              style={{ background: gradient([rgba(pageTint, 0.86), rgba(pageTint, 0)]) }}
            />
            <View layout={{ position: 'absolute', bottom: 28, left: 20, right: 20, alignItems: 'center' }}>
              <TitleLogo path={logo} name={title.name} width="78%" height={92} fontSize={34} lineHeight={40} />
            </View>
          </View>

          <View layout={{ paddingHorizontal: 20, gap: 18, paddingTop: 16 }}>
            {detailsLoading ? (
              <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  <SkeletonBlock width={64} height={28} />
                  <SkeletonBlock width={52} height={28} />
                  <SkeletonBlock width={112} height={28} />
                </View>
                <SkeletonBlock width={180} height={28} />
              </View>
            ) : (
              <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  {title.source === 'online' ? <FactChip icon={globeIcon} /> : null}
                  {facts.map((fact) => (
                    <FactChip key={fact} label={fact} />
                  ))}
                </View>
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
            )}

            <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 44 }}>
              {detailsLoading ? <SkeletonBlock width={105} height={21} /> : title.rating > 0 ? <StarRating score={score} /> : <View layout={{ width: 105, height: 21 }} />}
              <Pressable
                onPress={() => toggleWatchlist(title.id)}
                layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                style={{ background: watchlisted ? colors.brand : colors.elevated, cornerRadius: 999 }}
              >
                <Icon source={watchlisted ? minusIcon : plusIcon} size={17} color={watchlisted ? colors.onBrand : colors.ink} />
              </Pressable>
            </View>

            <View layout={{ gap: 8, minHeight: 132 }}>
              {detailsLoading ? (
                <>
                  <View layout={{ gap: 6 }}>
                    <SkeletonBlock width="100%" height={14} />
                    <SkeletonBlock width="94%" height={14} />
                    <SkeletonBlock width="88%" height={14} />
                    <SkeletonBlock width="56%" height={14} />
                  </View>
                  <SkeletonBlock width={92} height={16} />
                </>
              ) : (
                <>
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
                </>
              )}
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
                <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <View ref={seasonTrigger} layout={{ flex: 1, flexShrink: 1 }}>
                    <Pressable
                      onPress={() => openSeasonMenu('season', seasonTrigger.current)}
                      layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' }}
                    >
                      <Text weight="bold" fontSize={17} color={colors.ink} numberOfLines={1}>{`Season ${season}`}</Text>
                      <Text weight="medium" fontSize={15} color={colors.muted}>{`(${activeSeason?.episodes ?? episodes.length})`}</Text>
                      <Icon source={chevronDownIcon} size={20} color={colors.ink} />
                    </Pressable>
                  </View>
                  <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View ref={sortTrigger}>
                      <CircleButton
                        icon={arrowUpDownIcon}
                        onPress={() => openSeasonMenu('sort', sortTrigger.current)}
                        size={44}
                        iconSize={19}
                        background={colors.elevated}
                        color={colors.ink}
                      />
                    </View>
                    <View ref={actionsTrigger}>
                      <CircleButton
                        icon={moreIcon}
                        onPress={() => openSeasonMenu('actions', actionsTrigger.current)}
                        size={44}
                        iconSize={20}
                        background={colors.elevated}
                        color={colors.ink}
                      />
                    </View>
                  </View>
                </View>
                <View layout={{ gap: 14 }}>
                  {visibleEpisodes.map((episode) => {
                    const current = entry?.season === episode.season && entry?.episode === episode.episode
                    const progressValue = current && entry ? entry.position / entry.duration : 0
                    const isWatched = isEpisodeWatched(episode.id, episode.season, episode.episode)
                    const isSelected = selectedEpisodes.includes(episode.id)
                    return (
                      <View key={episode.id} layout={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                        <Pressable
                          onPress={() => {
                            if (selecting) toggleSelected(episode.id)
                            else playEpisode(episode.season, episode.episode)
                          }}
                          onLongPress={() => {
                            if (!selecting) startSelection(episode.id)
                            else toggleSelected(episode.id)
                          }}
                          layout={{ flex: 1, flexDirection: 'row', gap: 14, alignItems: 'center', paddingHorizontal: 8, paddingVertical: 12 }}
                          style={{ background: selecting && isSelected ? alphaColor(colors.ink, 0.08) : 'transparent', cornerRadius: 10 }}
                          pressScale={0.98}
                        >
                          <View layout={{ width: 148, aspectRatio: 16 / 9, overflow: 'hidden' }} style={{ cornerRadius: 8, background: colors.surface }}>
                            <ArtworkImage url={posterUrl(episode.stillPath, 'w300')} />
                            {!selecting ? (
                              <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
                                <View layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }} style={{ background: '#FFFFFF', cornerRadius: 999 }}>
                                  <Icon source={playIcon} size={24} color="#000000" />
                                </View>
                              </View>
                            ) : null}
                            {!selecting ? (
                              <View layout={{ position: 'absolute', top: 6, right: 6, paddingHorizontal: 6, paddingVertical: 2 }} style={{ background: 'rgba(0,0,0,0.65)', cornerRadius: 5 }}>
                                <Text weight="medium" fontSize={10} color="#FFFFFF">{`${episode.runtime}:00`}</Text>
                              </View>
                            ) : null}
                            {progressValue > 0 || isWatched ? (
                              <View layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 }} style={{ background: 'rgba(255,255,255,0.18)' }}>
                                <View layout={{ height: 3, width: `${isWatched ? 100 : progressValue * 100}%` }} style={{ background: '#FFFFFF' }} />
                              </View>
                            ) : null}
                          </View>
                          <View layout={{ flex: 1, gap: 6 }}>
                            <Text weight="bold" fontSize={14} lineHeight={18} numberOfLines={1} color={colors.ink}>{episode.name}</Text>
                            <Text weight="regular" fontSize={12} lineHeight={18} numberOfLines={2} color={colors.muted}>{episode.overview || 'No description available.'}</Text>
                            <Text weight="medium" fontSize={11} color={colors.muted}>{`Episode ${episode.episode}`}</Text>
                          </View>
                        </Pressable>
                        <Pressable
                          onPress={() => selecting ? toggleSelected(episode.id) : markEpisode(episode)}
                          layout={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: selecting ? 1 : 0 }}
                          style={{
                            background: selecting ? (isSelected ? colors.brand : colors.surface) : (isWatched ? alphaColor(colors.ink, 0.10) : colors.elevated),
                            borderColor: colors.ink,
                            cornerRadius: 999,
                          }}
                        >
                          {selecting
                            ? (isSelected ? <Icon source={checkIcon} size={14} color={colors.onBrand} /> : null)
                            : <Icon source={eyeIcon} size={14} color={isWatched ? colors.ink : colors.muted} />}
                        </Pressable>
                      </View>
                    )
                  })}
                  {visibleEpisodes.length === 0 && title.source === 'online' && !title.onlineSeasonsLoaded?.includes(season) ? (
                    seasonFailure === season ? (
                      <PrimaryButton label="Retry loading episodes" onPress={() => {
                        setSeasonFailure(null)
                        setSeasonRetry((value) => value + 1)
                      }} />
                    ) : (
                      [0, 1, 2].map((index) => (
                        <View key={index} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                          <SkeletonBlock width={148} aspectRatio={16 / 9} />
                          <View layout={{ flex: 1, gap: 8 }}>
                            <SkeletonBlock width="74%" height={14} />
                            <SkeletonBlock width="90%" height={11} />
                            <SkeletonBlock width="55%" height={11} />
                          </View>
                        </View>
                      ))
                    )
                  ) : visibleEpisodes.length === 0 ? (
                    <Text fontSize={13} color={colors.muted} layout={{ paddingVertical: 10 }}>No episodes available.</Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {tab === 'more' ? (
              <View layout={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: '3%', rowGap: 18 }}>
                {related.length ? related.map((item) => (
                  <GridCard key={item.id} title={item} width="31.3%" online={item.source === 'online'} onPress={() => navigation.push('Title', { id: item.id })} />
                )) : title.source === 'online' && onlineRelated === null ? (
                  [0, 1, 2].map((index) => <SkeletonBlock key={index} width="31.3%" aspectRatio={2 / 3} />)
                ) : <Text fontSize={13} color={colors.muted}>Nothing similar yet</Text>}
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
                          <ArtworkImage url={posterUrl(person.profile, 'w185')} />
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
                    onPress={() => navigation.push('CustomCollection', { id: collection.id })}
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
      <TopFade />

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

      {seasonMenu?.kind === 'season' ? (
        <FloatingMenu anchor={seasonMenu.anchor} width={244} onClose={() => setSeasonMenu(null)}>
          {seasonOptions.map((seasonInfo) => (
            <FloatingMenuItem
              key={seasonInfo.number}
              label={`Season ${seasonInfo.number} (${seasonInfo.episodes})`}
              selected={seasonInfo.number === season}
              onPress={() => {
                setSeason(seasonInfo.number)
                setSelectedEpisodes([])
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'sort' ? (
        <FloatingMenu anchor={seasonMenu.anchor} align="end" width={184} onClose={() => setSeasonMenu(null)}>
          {(['oldest', 'newest'] as const).map((order) => (
            <FloatingMenuItem
              key={order}
              label={order === 'oldest' ? 'Oldest first' : 'Newest first'}
              selected={episodeSort === order}
              onPress={() => {
                setEpisodeSort(order)
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'actions' ? (
        <FloatingMenu anchor={seasonMenu.anchor} align="end" width={244} onClose={() => setSeasonMenu(null)}>
          <FloatingMenuItem
            label={seasonWatched ? 'Mark as unwatched' : 'Mark as watched'}
            icon={seasonWatched ? eyeOffIcon : eyeIcon}
            onPress={toggleSeasonWatched}
          />
        </FloatingMenu>
      ) : null}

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
            <MenuRow
              label={isHidden(title.id) ? 'Restore' : 'Remove this title'}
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

      {selecting ? (
        <View
          layout={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 14),
            gap: 10,
            borderWidth: 0.5,
          }}
          style={{ background: pageTint, borderColor: colors.line }}
        >
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <CircleButton icon={closeIcon} onPress={() => { setSelecting(false); setSelectedEpisodes([]) }} size={44} iconSize={18} />
            <Text weight="bold" fontSize={15} color={colors.ink} textAlign="center" layout={{ flex: 1 }}>
              {selectedEpisodes.length ? `${selectedEpisodes.length} selected` : 'Select episodes'}
            </Text>
            <Pressable
              onPress={toggleSelectAll}
              layout={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }}
              style={{ background: colors.surface, cornerRadius: 999 }}
            >
              <Text weight="bold" fontSize={12} color={colors.ink}>{allVisibleSelected ? 'Clear' : 'Select all'}</Text>
            </Pressable>
          </View>
          <View layout={{ flexDirection: 'row', gap: 10 }}>
            <View layout={{ flex: 1 }}>
              <PrimaryButton label="Mark as finished" onPress={finishSelected} disabled={!selectedEpisodes.length} />
            </View>
          </View>
        </View>
      ) : blockedMessage ? (
        <View
          layout={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 14),
            borderWidth: 0.5,
          }}
          style={{ background: pageTint, borderColor: colors.line }}
        >
          <View
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}
            style={{ background: colors.surface, cornerRadius: 16 }}
          >
            <Icon source={eyeOffIcon} size={20} color={colors.muted} />
            <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted} layout={{ flex: 1 }}>
              {blockedMessage}
            </Text>
          </View>
        </View>
      ) : (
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
        style={{ background: pageTint, borderColor: colors.line }}
      >
        <View layout={{ flex: 1 }}>
          <PrimaryButton label={playLabel} onPress={play} icon={playIcon} />
        </View>
        {trailer ? <CircleButton
          icon={filmIcon}
          onPress={openTrailer}
          size={52}
          iconSize={21}
          background={colors.surface}
          color={colors.ink}
        /> : null}
      </View>
      )}
    </View>
  )
}

function FactChip({ label, icon }: { label?: string; icon?: Parameters<typeof Icon>[0]['source'] }) {
  const colors = useColors()
  return (
    <View
      layout={{ minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 }}
      style={{ background: alphaColor(colors.ink, 0.10), cornerRadius: 999 }}
    >
      {icon ? <Icon source={icon} size={13} color={colors.ink} /> : null}
      {label ? <Text weight="medium" fontSize={12} color={colors.ink}>{label}</Text> : null}
    </View>
  )
}

function StarRating({ score }: { score: number }) {
  const colors = useColors()
  const size = 21
  const row = (color: string) => (
    <View layout={{ flexDirection: 'row' }}>
      {Array.from({ length: 5 }, (_, index) => (
        <Icon key={index} source={starIcon} size={size} color={color} />
      ))}
    </View>
  )
  return (
    <View layout={{ width: size * 5, height: size }}>
      {row(alphaColor(colors.ink, 0.22))}
      <View layout={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: (score / 5) * size * 5, overflow: 'hidden' }}>
        {row(colors.ink)}
      </View>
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
