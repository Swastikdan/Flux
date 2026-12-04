import { Image, ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import chevronLeft from '../assets/icons/chevron-left.svg'
import closeIcon from '../assets/icons/close.svg'
import listVideo from '../assets/icons/list-video.svg'
import lockIcon from '../assets/icons/lock.svg'
import moreIcon from '../assets/icons/more.svg'
import pauseIcon from '../assets/icons/pause.svg'
import playIcon from '../assets/icons/play.svg'
import skipBackIcon from '../assets/icons/skip-back.svg'
import skipForwardIcon from '../assets/icons/skip-forward.svg'
import speedIcon from '../assets/icons/speed.svg'
import subtitlesIcon from '../assets/icons/subtitles.svg'
import { Chip, CircleButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import { backdropPath, episodeName, episodesFor, getTitle, stillFor } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { imageLoader, posterUrl } from '../remote-image'
import { useApp } from '../state'
import { gradient, rgba, timeLabel, useColors } from '../theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const speeds = [1, 1.25, 1.5, 2]

type Stack = StackNavigationProp<RootStackParamList>

export function PlayerScreen({ route }: { route: { params: { id: string; season?: number; episode?: number } } }) {
  const title = getTitle(route.params.id)
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { progressFor, setProgress } = useApp()
  const entry = title ? progressFor(title.id) : undefined
  const [season, setSeason] = useState(route.params.season ?? entry?.season ?? 1)
  const [episode, setEpisode] = useState(route.params.episode ?? entry?.episode ?? 1)
  const duration = (title?.runtime ?? 90) * 60
  const resumable = entry && entry.duration > 0 && entry.position / entry.duration < 0.95
  const initial = resumable && (title?.kind === 'movie' || (entry.season === season && entry.episode === episode))
    ? Math.min(entry.position, duration)
    : 0
  const [position, setPosition] = useState(initial)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [locked, setLocked] = useState(false)
  const [subtitles, setSubtitles] = useState(true)
  const [drawer, setDrawer] = useState<'episodes' | 'settings' | null>(null)
  const positionRef = useRef(position)
  positionRef.current = position

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setPosition((value) => {
        const next = Math.min(duration, value + speed)
        if (next >= duration) setPlaying(false)
        return next
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [duration, playing, speed])

  useEffect(() => {
    if (!title) return
    const timer = setInterval(() => {
      const current = positionRef.current
      if (current <= 0) return
      setProgress(title.id, {
        position: current,
        duration,
        season: title.kind === 'series' ? season : undefined,
        episode: title.kind === 'series' ? episode : undefined,
      })
    }, 4000)
    return () => clearInterval(timer)
  }, [title, duration, season, episode, setProgress])

  useEffect(() => {
    return () => {
      if (!title) return
      if (positionRef.current > 0) {
        setProgress(title.id, {
          position: positionRef.current,
          duration,
          season: title.kind === 'series' ? season : undefined,
          episode: title.kind === 'series' ? episode : undefined,
        })
      }
    }
  }, [title, duration, season, episode, setProgress])

  const nextEpisode = useMemo(() => {
    if (!title || title.kind !== 'series') return null
    const seasonInfo = title.seasons?.find((value) => value.number === season)
    if (!seasonInfo) return null
    if (episode < seasonInfo.episodes) return { season, episode: episode + 1 }
    const nextSeason = title.seasons?.find((value) => value.number === season + 1)
    return nextSeason ? { season: nextSeason.number, episode: 1 } : null
  }, [title, season, episode])

  if (!title) {
    return (
      <View layout={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} style={{ background: '#000000' }}>
        <Text weight="bold" fontSize={18} color="#FFFFFF">Playback unavailable</Text>
        <Pressable onPress={() => navigation.goBack()} layout={{ padding: 16 }}>
          <Text weight="bold" fontSize={14} color="#FFFFFF">Close</Text>
        </Pressable>
      </View>
    )
  }

  const episodeLabel = title.kind === 'series' ? `S${season} E${episode} · ${episodeName(title, season, episode)}` : String(title.year)
  const subtitleLine = title.kind === 'series'
    ? episodesFor(title, season).find((entry) => entry.episode === episode)?.overview?.split('. ')[0]
    : undefined
  const remaining = Math.max(0, duration - position)
  const fraction = duration > 0 ? position / duration : 0
  const close = () => {
    setProgress(title.id, {
      position: positionRef.current,
      duration,
      season: title.kind === 'series' ? season : undefined,
      episode: title.kind === 'series' ? episode : undefined,
    })
    navigation.goBack()
  }
  const skip = (delta: number) => setPosition((value) => Math.min(duration, Math.max(0, value + delta)))
  const startEpisode = (nextSeason: number, nextNumber: number) => {
    setProgress(title.id, {
      position: positionRef.current,
      duration,
      season,
      episode,
    })
    setSeason(nextSeason)
    setEpisode(nextNumber)
    setPosition(0)
    setPlaying(true)
    setDrawer(null)
  }
  const advance = () => {
    if (!nextEpisode) return
    setProgress(title.id, {
      position: duration,
      duration,
      season,
      episode,
    })
    setSeason(nextEpisode.season)
    setEpisode(nextEpisode.episode)
    setPosition(0)
    setPlaying(true)
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: '#000000' }}>
      <Image
        image={imageLoader(posterUrl(
          (title.kind === 'series' ? stillFor(title.id, season, episode) : undefined)
            ?? title.backdropPath
            ?? backdropPath(title.id)
            ?? title.posterPath,
          'w780',
        ))}
        resizeMode="cover"
        layout={fill}
      />
      <View layout={fill} style={{ background: gradient([rgba('#000000', 0.18), rgba('#000000', 0.48), rgba('#000000', 0.94)], { x: 0, y: 0 }, { x: 0, y: 1 }) }} />

      {!locked ? (
        <View layout={{ flex: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12, paddingHorizontal: 18 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <CircleButton icon={chevronLeft} onPress={close} size={40} iconSize={22} background="rgba(0,0,0,0.42)" color="#FFFFFF" />
            <View layout={{ flex: 1, alignItems: 'center', gap: 2 }}>
              <Text weight="bold" fontSize={14} color="#FFFFFF" numberOfLines={1}>{title.name}</Text>
              <Text weight="regular" fontSize={11} color="rgba(255,255,255,0.68)" numberOfLines={1}>{episodeLabel}</Text>
            </View>
            <CircleButton icon={moreIcon} onPress={() => navigation.push('Title', { id: title.id })} size={40} iconSize={20} background="rgba(0,0,0,0.42)" color="#FFFFFF" />
          </View>

          <View layout={{ flex: 1 }} />

          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 34 }}>
            <CircleButton icon={skipBackIcon} onPress={() => skip(-10)} size={58} iconSize={24} background="rgba(0,0,0,0.42)" color="#FFFFFF" />
            <CircleButton
              icon={playing ? pauseIcon : playIcon}
              onPress={() => setPlaying((value) => !value)}
              size={82}
              iconSize={32}
              background={colors.brand}
              color={colors.onBrand}
            />
            <CircleButton icon={skipForwardIcon} onPress={() => skip(10)} size={58} iconSize={24} background="rgba(0,0,0,0.42)" color="#FFFFFF" />
          </View>

          <View layout={{ flex: 1 }} />

          {subtitles && subtitleLine ? (
            <View layout={{ alignItems: 'center', paddingBottom: 14 }}>
              <View layout={{ paddingHorizontal: 12, paddingVertical: 5, maxWidth: '86%' }} style={{ background: 'rgba(0,0,0,0.5)', cornerRadius: 6 }}>
                <Text weight="medium" fontSize={13} textAlign="center" numberOfLines={2} color="#FFFFFF">
                  {subtitleLine}
                </Text>
              </View>
            </View>
          ) : null}

          <View layout={{ height: 24, flexDirection: 'row', alignItems: 'center' }}>
            <View layout={{ position: 'absolute', left: 0, right: 0, height: 3 }} style={{ background: 'rgba(255,255,255,0.28)', cornerRadius: 99 }}>
              <View layout={{ height: 3, width: `${fraction * 100}%` }} style={{ background: colors.brand, cornerRadius: 99 }} />
            </View>
            {Array.from({ length: 10 }, (_, index) => (
              <Pressable
                key={index}
                onPress={() => setPosition((index / 10) * duration)}
                layout={{ flex: 1, height: 24 }}
                pressScale={1}
              >
                <View />
              </Pressable>
            ))}
          </View>
          <View layout={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 2 }}>
            <Text weight="medium" fontSize={11} color="#FFFFFF">{timeLabel(position)}</Text>
            <Text weight="medium" fontSize={11} color="rgba(255,255,255,0.66)">-{timeLabel(remaining)}</Text>
          </View>

          <View layout={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 18, paddingBottom: 6 }}>
            <PlayerAction icon={speedIcon} label={`${speed}x`} onPress={() => setDrawer('settings')} />
            <PlayerAction icon={lockIcon} label="Lock" onPress={() => setLocked(true)} />
            {title.kind === 'series' ? (
              <PlayerAction icon={listVideo} label="Episodes" onPress={() => setDrawer('episodes')} />
            ) : null}
            <PlayerAction icon={subtitlesIcon} label="Audio & Subtitles" onPress={() => setDrawer('settings')} active={subtitles} />
            <PlayerAction
              icon={skipForwardIcon}
              label="Next Episode"
              onPress={advance}
              disabled={!nextEpisode}
            />
          </View>
        </View>
      ) : (
        <View layout={{ flex: 1, paddingTop: insets.top + 12, paddingRight: 18, alignItems: 'flex-end' }}>
          <CircleButton icon={lockIcon} onPress={() => setLocked(false)} size={44} iconSize={20} background="rgba(0,0,0,0.5)" color="#FFFFFF" />
        </View>
      )}

      {drawer ? (
        <View layout={fill}>
          <Pressable onPress={() => setDrawer(null)} layout={fill} pressScale={1} style={{ background: 'rgba(0,0,0,0.5)' }} />
          <View
            layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 8, paddingHorizontal: 12, paddingBottom: Math.max(insets.bottom, 12) }}
            style={{ background: '#18181B', cornerRadius: 24 }}
          >
            <View layout={{ width: 40, height: 4, alignSelf: 'center', marginBottom: 10 }} style={{ background: '#3A3A3D', cornerRadius: 2 }} />
            <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 12 }}>
              <Text weight="bold" fontSize={22} color="#FCFCFC" layout={{ flex: 1 }}>
                {drawer === 'episodes' ? 'Episodes' : 'Playback'}
              </Text>
              <CircleButton icon={closeIcon} onPress={() => setDrawer(null)} size={44} iconSize={20} background="#232325" color="#FCFCFC" />
            </View>

            {drawer === 'episodes' ? (
              <View layout={{ gap: 12 }}>
                <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8 }}>
                  {(title.seasons?.length ? title.seasons : [{ number: 1, episodes: 0, year: title.year }]).map((seasonInfo) => (
                    <Chip
                      key={seasonInfo.number}
                      label={`Season ${seasonInfo.number}`}
                      selected={season === seasonInfo.number}
                      onPress={() => setSeason(seasonInfo.number)}
                    />
                  ))}
                </View>
                <View layout={{ height: 360 }}>
                  <ScrollView layout={{ flex: 1 }} showsVerticalScrollIndicator={false}>
                    <ScrollViewContent layout={{ gap: 10, paddingBottom: 8 }}>
                      {episodesFor(title, season).map((entry) => {
                        const active = entry.season === season && entry.episode === episode
                        return (
                          <Pressable
                            key={entry.id}
                            onPress={() => startEpisode(entry.season, entry.episode)}
                            layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderWidth: 1 }}
                            style={{
                              background: active ? 'rgba(252,252,252,0.10)' : 'transparent',
                              borderColor: active ? 'rgba(252,252,252,0.25)' : 'transparent',
                              cornerRadius: 12,
                            }}
                          >
                            <View layout={{ width: 112, height: 63, overflow: 'hidden' }} style={{ background: '#232325', cornerRadius: 8 }}>
                              <Image
                                image={imageLoader(posterUrl(stillFor(title.id, entry.season, entry.episode) ?? entry.stillPath, 'w300'))}
                                resizeMode="cover"
                                layout={fill}
                              />
                            </View>
                            <View layout={{ flex: 1, gap: 2 }}>
                              <Text weight="bold" fontSize={13} numberOfLines={1} color="#FCFCFC">{entry.name}</Text>
                              <Text weight="regular" fontSize={11} color="#9F9FA9">{`S${entry.season} E${entry.episode} · ${entry.runtime} min`}</Text>
                            </View>
                            {active ? <Icon source={playIcon} size={16} color="#FCFCFC" /> : null}
                          </Pressable>
                        )
                      })}
                      {!episodesFor(title, season).length ? (
                        <Text weight="regular" fontSize={13} color="#9F9FA9" layout={{ padding: 12 }}>
                          Episodes are still loading.
                        </Text>
                      ) : null}
                    </ScrollViewContent>
                  </ScrollView>
                </View>
              </View>
            ) : (
              <View layout={{ gap: 16, paddingHorizontal: 8, paddingBottom: 8 }}>
                <View layout={{ gap: 8 }}>
                  <Text weight="medium" fontSize={13} color="#9F9FA9">Speed</Text>
                  <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {speeds.map((value) => (
                      <Chip key={value} label={`${value}x`} selected={speed === value} onPress={() => setSpeed(value)} />
                    ))}
                  </View>
                </View>
                <View layout={{ gap: 8 }}>
                  <Text weight="medium" fontSize={13} color="#9F9FA9">Audio</Text>
                  <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {['File default', 'English', 'Spanish'].map((value) => (
                      <Chip key={value} label={value} selected={value === 'File default'} onPress={() => {}} />
                    ))}
                  </View>
                </View>
                <View layout={{ gap: 8 }}>
                  <Text weight="medium" fontSize={13} color="#9F9FA9">Subtitles</Text>
                  <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Chip label="Off" selected={!subtitles} onPress={() => setSubtitles(false)} />
                    <Chip label="English" selected={subtitles} onPress={() => setSubtitles(true)} />
                  </View>
                </View>
              </View>
            )}
          </View>
        </View>
      ) : null}
    </View>
  )
}

function PlayerAction({
  icon,
  label,
  onPress,
  active = false,
  disabled = false,
}: {
  icon: Parameters<typeof Icon>[0]['source']
  label: string
  onPress: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} layout={{ alignItems: 'center', gap: 5, width: 66 }} style={{ opacity: disabled ? 0.35 : 1 }}>
      <View layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }} style={{ background: active ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.38)', cornerRadius: 999 }}>
        <Icon source={icon} size={19} color={active ? '#0A0A0A' : '#FFFFFF'} />
      </View>
      <Text weight="medium" fontSize={9.5} textAlign="center" numberOfLines={1} color="rgba(255,255,255,0.82)">{label}</Text>
    </Pressable>
  )
}
