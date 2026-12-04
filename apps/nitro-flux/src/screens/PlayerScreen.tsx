import { FluxVideo, FluxVideoHost } from 'app-fluxvideo'
import { Image, ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import checkIcon from '../assets/icons/check.svg'
import chevronLeft from '../assets/icons/chevron-left.svg'
import closeIcon from '../assets/icons/close.svg'
import fullscreenIcon from '../assets/icons/fullscreen.svg'
import listVideo from '../assets/icons/list-video.svg'
import lockIcon from '../assets/icons/lock.svg'
import pauseIcon from '../assets/icons/pause.svg'
import playIcon from '../assets/icons/play.svg'
import skipBackIcon from '../assets/icons/skip-back.svg'
import skipForwardIcon from '../assets/icons/skip-forward.svg'
import slidersIcon from '../assets/icons/sliders.svg'
import speedIcon from '../assets/icons/speed.svg'
import subtitlesIcon from '../assets/icons/subtitles.svg'
import { Chip, CircleButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import { episodeName, episodesFor, getTitle, stillFor } from '../data/catalog'
import { loadServerDetail, loadServerPlayback, reportServerProgress, serverTranscodeUrl } from '../server/catalog'
import { playbackSource } from '../media-source'
import type { RootStackParamList } from '../navigation'
import { imageLoader, posterUrl } from '../remote-image'
import { useApp } from '../state'
import { gradient, rgba, timeLabel } from '../theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const speeds = [0.5, 1, 1.25, 1.5, 2]
const fitModes = ['cover', 'contain', 'fill'] as const

type Stack = StackNavigationProp<RootStackParamList>
type Drawer = 'episodes' | 'settings' | null

export function PlayerScreen({ route }: { route: { params: { id: string; season?: number; episode?: number } } }) {
  const title = getTitle(route.params.id)
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const { preferences, progressFor, setProgress, serverSession } = useApp()
  const entry = title ? progressFor(title.id) : undefined
  const [season, setSeason] = useState(route.params.season ?? entry?.season ?? 1)
  const [episode, setEpisode] = useState(route.params.episode ?? entry?.episode ?? 1)
  const resumable = entry && entry.duration > 0 && entry.position / entry.duration < 0.95
  const initial = resumable && (title?.kind === 'movie' || (entry.season === season && entry.episode === episode))
    ? Math.min(entry.position, entry.duration)
    : 0
  const [position, setPosition] = useState(initial)
  const [duration, setDuration] = useState((title?.runtime ?? 90) * 60)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [locked, setLocked] = useState(false)
  const [subtitles, setSubtitles] = useState(true)
  const [drawer, setDrawer] = useState<Drawer>(null)
  const [fitMode, setFitMode] = useState<typeof fitModes[number]>('cover')
  const [watched, setWatched] = useState<string[]>([])
  const positionRef = useRef(position)
  const durationRef = useRef(duration)
  const playingRef = useRef(playing)
  positionRef.current = position
  durationRef.current = duration
  playingRef.current = playing
  const firstLoad = useRef(true)
  const video = useMemo(() => new FluxVideo(), [])
  const [source, setSource] = useState<string | undefined>(
    title?.source === 'server' ? undefined : playbackSource(title),
  )
  const [sourceHeaders, setSourceHeaders] = useState<Record<string, string>>({})
  const [sourceError, setSourceError] = useState('')
  const [serverItemId, setServerItemId] = useState<number | undefined>(title?.server?.itemId)
  const [serverFileId, setServerFileId] = useState<number | undefined>(title?.server?.fileId ?? title?.server?.playFileId ?? undefined)
  const [serverTranscoded, setServerTranscoded] = useState(false)

  const nextEpisode = useMemo(() => {
    if (!title || title.kind !== 'series') return null
    const seasonInfo = title.seasons?.find((value) => value.number === season)
    if (!seasonInfo) return null
    if (episode < seasonInfo.episodes) return { season, episode: episode + 1 }
    const nextSeason = title.seasons?.find((value) => value.number === season + 1)
    return nextSeason ? { season: nextSeason.number, episode: 1 } : null
  }, [title, season, episode])
  const advanceRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!title) return
    if (title.source !== 'server') {
      setSource(playbackSource(title))
      setSourceHeaders({})
      setSourceError('')
      setServerItemId(title.server?.itemId)
      return
    }
    if (!serverSession) {
      setSourceError('Connect to Flux Server to play this title.')
      return
    }
    let live = true
    setSource(undefined)
    setSourceError('')
    void (async () => {
      let current = title
      const entry = current.kind === 'series'
        ? episodesFor(current, season).find((value) => value.episode === episode)
        : undefined
      if (current.kind === 'series' && !entry?.fileId) {
        current = await loadServerDetail(serverSession, current)
      }
      const playback = await loadServerPlayback(serverSession, current, season, episode)
      if (!live) return
      setSource(playback.url)
      setSourceHeaders(playback.headers)
      setServerItemId(playback.itemId)
      setServerFileId(playback.fileId)
      setServerTranscoded(false)
      if (playback.duration > 0) setDuration(playback.duration)
    })().catch((error) => {
      if (live) setSourceError(error instanceof Error ? error.message : 'This title could not be opened.')
    })
    return () => { live = false }
  }, [title, season, episode, serverSession])

  useEffect(() => {
    if (!source || title?.source !== 'server' || serverTranscoded || !serverSession || !serverFileId) return
    const timer = setTimeout(() => {
      if (positionRef.current > 0.5) return
      setServerTranscoded(true)
      setSource(serverTranscodeUrl(serverSession, serverFileId, 720))
      setSourceHeaders(serverSession ? { Authorization: `Bearer ${serverSession.token}` } : {})
    }, 8_000)
    return () => clearTimeout(timer)
  }, [source, title, serverTranscoded, serverSession, serverFileId])

  useEffect(() => {
    if (!source) return
    const start = firstLoad.current ? initial : 0
    firstLoad.current = false
    video.load(source, JSON.stringify(sourceHeaders), start, speed, false, !playingRef.current)
    video.setResizeMode(fitMode)
    const orientation = setTimeout(() => video.setFullscreen(true), 450)
    return () => clearTimeout(orientation)
    // The source changes only when the selected episode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, source, season, episode])

  useEffect(() => {
    const progressSub = video.addOnProgressListener((next, total) => {
      setPosition(next)
      if (total > 0) setDuration(total)
    })
    const endedSub = video.addOnEndedListener(() => {
      if (preferences.autoNext) advanceRef.current?.()
      else setPlaying(false)
    })
    return () => {
      progressSub.remove()
      endedSub.remove()
    }
  }, [video, preferences.autoNext])

  useEffect(() => {
    if (playing) void video.play()
    else void video.pause()
  }, [video, playing])

  useEffect(() => {
    void video.setRate(speed)
  }, [video, speed])

  useEffect(() => {
    void video.setResizeMode(fitMode)
  }, [video, fitMode])

  useEffect(() => {
    if (!title) return
    const timer = setInterval(() => {
      const current = positionRef.current
      if (current <= 0) return
      setProgress(title.id, {
        position: current,
        duration: durationRef.current,
        season: title.kind === 'series' ? season : undefined,
        episode: title.kind === 'series' ? episode : undefined,
      })
    }, 4000)
    return () => clearInterval(timer)
  }, [title, season, episode, setProgress])

  const saveProgress = () => {
    if (!title || positionRef.current <= 0) return
    setProgress(title.id, {
      position: positionRef.current,
      duration: durationRef.current,
      season: title.kind === 'series' ? season : undefined,
      episode: title.kind === 'series' ? episode : undefined,
    })
    if (title.source === 'server' && serverSession && serverItemId) {
      void reportServerProgress(
        serverSession,
        serverItemId,
        positionRef.current,
        durationRef.current,
        durationRef.current > 0 && positionRef.current / durationRef.current >= 0.95,
      ).catch(() => {})
    }
  }

  useEffect(() => {
    return () => {
      saveProgress()
      void video.setFullscreen(false)
      video.dispose()
    }
    // The player owns this surface for its whole lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video])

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

  const episodeLabel = title.kind === 'series'
    ? `S${season} E${episode} · ${episodeName(title, season, episode)}`
    : (title.year ? String(title.year) : 'Scanned video')
  const subtitleLine = title.kind === 'series'
    ? episodesFor(title, season).find((entry) => entry.episode === episode)?.overview?.split('. ')[0]
    : undefined
  const remaining = Math.max(0, duration - position)
  const fraction = duration > 0 ? Math.min(1, position / duration) : 0
  const close = () => {
    saveProgress()
    navigation.goBack()
  }
  const seek = (value: number) => {
    const next = Math.min(duration, Math.max(0, value))
    setPosition(next)
    void video.seekTo(next)
  }
  const skip = (delta: number) => seek(positionRef.current + delta)
  const startEpisode = (nextSeason: number, nextNumber: number) => {
    saveProgress()
    setSeason(nextSeason)
    setEpisode(nextNumber)
    setPosition(0)
    setDuration((title.runtime || 90) * 60)
    setPlaying(true)
    setDrawer(null)
  }
  const advance = () => {
    if (!nextEpisode) return
    startEpisode(nextEpisode.season, nextEpisode.episode)
  }
  advanceRef.current = advance

  return (
    <View layout={{ flex: 1 }} style={{ background: '#000000' }}>
      <FluxVideoHost video={video} layout={fill} />
      <View layout={fill} style={{ background: gradient([rgba('#000000', 0.34), rgba('#000000', 0.02), rgba('#000000', 0.62)], { x: 0, y: 0 }, { x: 0, y: 1 }) }} />
      {sourceError ? (
        <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 }}>
          <Text weight="bold" fontSize={17} color="#FFFFFF" textAlign="center">Playback unavailable</Text>
          <Text weight="regular" fontSize={13} color="rgba(255,255,255,0.7)" textAlign="center">{sourceError}</Text>
        </View>
      ) : null}

      {!locked ? (
        <View layout={{ ...fill, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 10 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 12 }}>
            <CircleButton icon={chevronLeft} onPress={close} size={48} iconSize={22} background="rgba(0,0,0,0.4)" color="#FFFFFF" />
            <View layout={{ flex: 1, alignItems: 'center', gap: 1 }}>
              <Text weight="bold" fontSize={15} color="#FFFFFF" numberOfLines={1}>{title.name}</Text>
              <Text weight="regular" fontSize={11} color="rgba(255,255,255,0.7)" numberOfLines={1}>{episodeLabel}</Text>
            </View>
            <CircleButton
              icon={fullscreenIcon}
              onPress={() => setFitMode(fitModes[(fitModes.indexOf(fitMode) + 1) % fitModes.length]!)}
              size={48}
              iconSize={21}
              background="rgba(0,0,0,0.4)"
              color="#FFFFFF"
            />
            <CircleButton icon={slidersIcon} onPress={() => setDrawer('settings')} size={48} iconSize={20} background="rgba(0,0,0,0.4)" color="#FFFFFF" />
          </View>

          <View layout={{ flex: 1 }} />

          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 40 }}>
            <Pressable onPress={() => skip(-preferences.seekSeconds)} layout={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center' }}>
              <Icon source={skipBackIcon} size={30} color="#FFFFFF" />
            </Pressable>
            <Pressable onPress={() => setPlaying((value) => !value)} layout={{ width: 76, height: 76, alignItems: 'center', justifyContent: 'center' }}>
              <Icon source={playing ? pauseIcon : playIcon} size={46} color="#FFFFFF" />
            </Pressable>
            <Pressable onPress={() => skip(preferences.seekSeconds)} layout={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center' }}>
              <Icon source={skipForwardIcon} size={30} color="#FFFFFF" />
            </Pressable>
          </View>

          <View layout={{ flex: 1 }} />

          {subtitles && subtitleLine ? (
            <View layout={{ alignItems: 'center', paddingBottom: 12 }}>
              <View layout={{ paddingHorizontal: 12, paddingVertical: 5, maxWidth: '78%' }} style={{ background: 'rgba(0,0,0,0.55)', cornerRadius: 6 }}>
                <Text weight="medium" fontSize={13} textAlign="center" numberOfLines={2} color="#FFFFFF">
                  {subtitleLine}
                </Text>
              </View>
            </View>
          ) : null}

          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 22 }}>
            <Text weight="medium" fontSize={12} color="rgba(255,255,255,0.85)" layout={{ width: 52 }}>{timeLabel(position)}</Text>
            <View layout={{ flex: 1, height: 4, justifyContent: 'center' }}>
              <View layout={{ height: 4, width: '100%' }} style={{ background: 'rgba(255,255,255,0.22)', cornerRadius: 999 }}>
                <View layout={{ height: 4, width: `${fraction * 100}%` }} style={{ background: '#FFFFFF', cornerRadius: 999 }} />
              </View>
              <View
                layout={{ position: 'absolute', top: -5, left: `${fraction * 100}%`, width: 14, height: 14, marginLeft: -7 }}
                style={{ background: '#FFFFFF', cornerRadius: 999 }}
              />
              {Array.from({ length: 20 }, (_, index) => (
                <Pressable
                  key={index}
                  onPress={() => seek(((index + 0.5) / 20) * duration)}
                  layout={{ position: 'absolute', left: `${(index / 20) * 100}%`, width: '5%', height: 32, top: -14 }}
                  pressScale={1}
                >
                  <View />
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => seek(duration - 30)} layout={{ width: 52, alignItems: 'flex-end' }}>
              <Text weight="medium" fontSize={12} color="rgba(255,255,255,0.85)">-{timeLabel(remaining)}</Text>
            </Pressable>
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingTop: 10, paddingHorizontal: 14, flexWrap: 'wrap' }}>
            <ToolButton icon={speedIcon} label={`Speed (${speed}×)`} onPress={() => setDrawer('settings')} />
            <ToolButton icon={lockIcon} label="Lock" onPress={() => setLocked(true)} />
            {title.kind === 'series' ? <ToolButton icon={listVideo} label="Episodes" onPress={() => setDrawer('episodes')} /> : null}
            <ToolButton icon={subtitlesIcon} label="Audio & Subtitles" onPress={() => setDrawer('settings')} active={subtitles} />
            {nextEpisode ? <ToolButton icon={skipForwardIcon} label="Next Ep." onPress={advance} /> : null}
          </View>
        </View>
      ) : (
        <View layout={{ flex: 1, paddingTop: insets.top + 12, paddingRight: 18, alignItems: 'flex-end' }}>
          <CircleButton icon={lockIcon} onPress={() => setLocked(false)} size={48} iconSize={20} background="rgba(0,0,0,0.55)" color="#FFFFFF" />
        </View>
      )}

      {drawer ? (
        <View layout={fill}>
          <Pressable onPress={() => setDrawer(null)} layout={fill} pressScale={1} style={{ background: 'rgba(0,0,0,0.56)' }} />
          <View
            layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 400, borderWidth: 0.5 }}
            style={{ background: '#111113', borderColor: 'rgba(255,255,255,0.12)' }}
          >
            <View layout={{ flex: 1, paddingTop: Math.max(insets.top, 12) }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderWidth: 0.5 }} style={{ borderColor: 'rgba(255,255,255,0.10)' }}>
                <Text weight="bold" fontSize={17} color="#FFFFFF" layout={{ flex: 1 }}>
                  {drawer === 'episodes' ? `Episodes (${episodesFor(title, season).length})` : 'Player settings'}
                </Text>
                <CircleButton icon={closeIcon} onPress={() => setDrawer(null)} size={44} iconSize={18} background="rgba(255,255,255,0.12)" color="#FFFFFF" />
              </View>

              {drawer === 'episodes' ? (
                <View layout={{ flex: 1 }}>
                  <ScrollView layout={{ flex: 1 }} showsVerticalScrollIndicator={false}>
                    <ScrollViewContent layout={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 20), gap: 12 }}>
                      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {(title.seasons?.length ? title.seasons : [{ number: 1, episodes: 0, year: title.year }]).map((seasonInfo) => (
                          <Chip
                            key={seasonInfo.number}
                            label={`Season ${seasonInfo.number}`}
                            selected={season === seasonInfo.number}
                            onPress={() => setSeason(seasonInfo.number)}
                          />
                        ))}
                      </View>
                      {episodesFor(title, season).map((entry) => {
                        const active = entry.season === season && entry.episode === episode
                        const isWatched = watched.includes(entry.id)
                        return (
                          <View key={entry.id} layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Pressable
                              onPress={() => startEpisode(entry.season, entry.episode)}
                              layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderWidth: 1 }}
                              style={{
                                background: active ? 'rgba(252,252,252,0.10)' : 'transparent',
                                borderColor: active ? 'rgba(252,252,252,0.22)' : 'transparent',
                                cornerRadius: 10,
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
                            </Pressable>
                            <Pressable
                              onPress={() => setWatched((current) => current.includes(entry.id) ? current.filter((id) => id !== entry.id) : [...current, entry.id])}
                              layout={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}
                              style={{ background: isWatched || active ? '#FCFCFC' : 'rgba(255,255,255,0.12)', cornerRadius: 999 }}
                            >
                              {isWatched || active ? <Icon source={checkIcon} size={15} color="#18181B" /> : null}
                            </Pressable>
                          </View>
                        )
                      })}
                      {!episodesFor(title, season).length ? (
                        <Text weight="regular" fontSize={13} color="#9F9FA9" layout={{ padding: 12 }}>Episodes are still loading.</Text>
                      ) : null}
                    </ScrollViewContent>
                  </ScrollView>
                </View>
              ) : (
                <ScrollView layout={{ flex: 1 }} showsVerticalScrollIndicator={false}>
                  <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: Math.max(insets.bottom, 20), gap: 20 }}>
                    <View layout={{ gap: 8 }}>
                      <Text weight="medium" fontSize={13} color="#9F9FA9">Speed</Text>
                      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {speeds.map((value) => (
                          <Chip key={value} label={`${value}×`} selected={speed === value} onPress={() => setSpeed(value)} />
                        ))}
                      </View>
                    </View>
                    <View layout={{ gap: 8 }}>
                      <Text weight="medium" fontSize={13} color="#9F9FA9">Audio</Text>
                      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {['File default', 'English', 'Spanish'].map((value, index) => (
                          <Chip key={value} label={value} selected={index === 0} onPress={() => {}} />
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
                    <View layout={{ gap: 8 }}>
                      <Text weight="medium" fontSize={13} color="#9F9FA9">Video quality</Text>
                      <Text weight="regular" fontSize={13} lineHeight={20} color="#FCFCFC">Original file quality. No video conversion.</Text>
                    </View>
                  </ScrollViewContent>
                </ScrollView>
              )}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  )
}

function ToolButton({
  icon,
  label,
  onPress,
  active = false,
}: {
  icon: Parameters<typeof Icon>[0]['source']
  label: string
  onPress: () => void
  active?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      layout={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}
      style={{ background: active ? 'rgba(255,255,255,0.14)' : 'transparent', cornerRadius: 999 }}
    >
      <Icon source={icon} size={20} color="#FFFFFF" />
      <Text weight="medium" fontSize={14} numberOfLines={1} color="#FFFFFF">{label}</Text>
    </Pressable>
  )
}
