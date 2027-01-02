import moreIcon from '@/assets/icons/more.svg'
import { androidCaption, pipControls } from '@/android-playback'
import { labEnabled, useLabEnabled } from '@/labs'
import { desktop, tv, useDesktopMenu, usePlayerPointer, useRemoteKeys } from '@/desktop'
import { Platform } from 'nitro-ui-core'
import { DesktopDialog } from 'nitro-ui-desktop'
import {
  AUTO_SKIP_COUNTDOWN_SECONDS,
  applySkipBehavior,
  isLearnedSkipKind,
  validatedSkipMarkers,
  watchSegmentLabel,
  type LearnedSkipKind,
  type SkipBehaviorAction,
  type SkipBehaviorMap,
  type SkipMarkerKind,
  type SkipMarkers,
} from '@flux/media-core'
import { loadSkipMarkers, reportSkipBehavior } from '@/skip-markers'
import { FluxVideo, FluxVideoHost } from 'app-fluxvideo'
import {
  AnimationCurve,
  GestureRecognizerState,
  List,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  ScrollViewContent,
  TapGestureRecognizer,
  View,
  ViewControllerContext,
  ListDataSource,
  useSafeAreaInsets,
  type Animator,
  type ListItem,
  type ListRenderers,
  type ViewRef,
} from 'nitro-ui-renderer'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import chevronDownIcon from '@/assets/icons/chevron-down.svg'
import clockIcon from '@/assets/icons/clock.svg'
import closeIcon from '@/assets/icons/close.svg'
import eyeIcon from '@/assets/icons/eye.svg'
import filmIcon from '@/assets/icons/film.svg'
import fullscreenIcon from '@/assets/icons/fullscreen.svg'
import listVideo from '@/assets/icons/list-video.svg'
import lockIcon from '@/assets/icons/lock.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import seekBackIcon from '@/assets/icons/seek-back.svg'
import seekForwardIcon from '@/assets/icons/seek-forward.svg'
import skipForwardIcon from '@/assets/icons/skip-forward.svg'
import speedIcon from '@/assets/icons/speed.svg'
import subtitlesIcon from '@/assets/icons/subtitles.svg'
import { ArtworkImage } from '@/components/ArtworkImage'
import {
  anchorOf,
  FloatingMenu,
  FloatingMenuItem,
  type MenuAnchor,
} from '@/components/FloatingMenu'
import { Chip, BackButton, CircleButton, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { FluxSpinner } from '@/components/PullToRefresh'
import {
  AUTO_NEXT_COUNTDOWN_SECONDS,
  AudioPanel,
  BoostBadge,
  FitToast,
  LockedOverlay,
  PlaybackEndActions,
  PlayerOption,
  PlayerOptionsPanel,
  PlayFromStartPrompt,
  ScrubPreview,
  SeekSideOverlay,
  SpeedPanel,
  type ScrubPreviewHandle,
  type TrackOption,
} from '@/components/PlayerOverlays'
import { PlayerMenu, type PlayerMenuPage } from '@/components/PlayerMenu'
import { VolumeButton, VolumeSlider, useVolumeHover } from '@/components/VolumeControl'
import { PlayerTimeline, type PlayerTimelineHandle } from '@/components/PlayerTimeline'
import { Pressable } from '@/components/Pressable'
import { MotionAllowed } from '@/components/Shimmer'
import { Text } from '@/components/Text'
import { episodeName, episodesFor, getTitle, nextLibraryEpisode, type Title } from '@/data/catalog'
import { directVideoName, parseDirectVideoUrl } from '@/direct-video'
import type { RootStackParamList } from '@/navigation'
import { playbackSource } from '@/media-source'
import { triggerHaptic } from '@/haptics'
import { offlineUriFor } from '@/offline-downloads'
import {
  matchSavedTrack,
  normalizeSubtitleSize,
  normalizeSubtitleStyle,
  playerTracks,
  preferredTrack,
  rememberTrack,
  seasonTrackKey,
  type SavedTrack,
  type SeasonTrackChoice,
  type SubtitleStylePreset,
} from '@/player-tracks'
import { usePlayerLayout } from '@/player-layout'
import { posterUrl } from '@/remote-image'
import {
  loadServerDetail,
  loadServerPlayback,
  loadServerWatch,
  type ServerPlayback,
} from '@/server/catalog'
import {
  localPlayback,
  mobileFallbackQuality,
  playbackClock,
  playbackRequest,
  sharedStart,
  type PlaybackSource,
} from '@/server/playback-source'
import { useApp, usePlaybackProgress } from '@/state'
import { readJson, writeJson } from '@/storage'
import { ColorContext, gradient, palettes, rgba, timeLabel, useColors } from '@/theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const elevated = '#232325'
const overlayButton = 'rgba(35,35,37,0.86)'
const tonal = '#2C2C2E'
const ink = '#FCFCFC'
const muted = '#A6A6A8'
const subtitleKey = 'player.subtitleBottomPercent'
const subtitleStyleKey = 'player.subtitleStyle'
const subtitleSizeKey = 'player.subtitleSizePercent'
const secondaryPositionKey = 'player.secondaryTopPercent'
const volumeKey = 'player.volume'
const seasonTracksKey = 'player.seasonTracks.v1'
const fitModes = ['contain', 'cover', 'fill'] as const
const fitLabels = { contain: 'Best fit', cover: 'Crop to fill', fill: 'Stretch to fill' } as const
const DOUBLE_TAP_MS = 300
const SEEK_BURST_MS = 1200
const AUTO_HIDE_MS = 5000
const RESTART_PROMPT_MS = 10000

const SLEEP_CHOICES = [
  ['off', 'Off'],
  [15, '15 min'],
  [30, '30 min'],
  [60, '60 min'],
  ['end', 'End of video'],
] as const

type SleepChoice = (typeof SLEEP_CHOICES)[number][0]
type Drawer = 'episodes' | null
type StreamChoice = PlaybackSource extends infer Source
  ? Source extends PlaybackSource
    ? Omit<Source, 'headers' | 'startAt'>
    : never
  : never
type Tracks = { audio?: TrackOption[]; text?: TrackOption[]; secondary?: TrackOption[] }

function formatChromeTitle(
  titleName: string,
  kind: 'movie' | 'series',
  season: number,
  episode: number,
  epName: string,
) {
  if (kind !== 'series') return titleName || 'Flux'
  const cleaned = epName
    .replace(/^(?:S\d+[\s._-]*E\d+|Season\s*\d+\s*Episode\s*\d+|Episode\s*\d+)\s*[:·._-]?\s*/i, '')
    .trim()
  return `${desktop && titleName ? titleName + "  ·  " : ""}S${season}:E${episode}${cleaned ? ` "${cleaned}"` : ''}`
}

type DrawerCellTypes = {
  episode: {
    obscured: boolean
    id: string
    name: string
    season: number
    episode: number
    runtime: number
    stillPath: string
    active: boolean
    isWatched: boolean
    onPlay: () => void
    onToggleWatched: () => void
  }
  empty: { message: string }
}

const drawerRenderers: ListRenderers<DrawerCellTypes> = {
  episode: ({ item }) => {
    const entry = item.data
    return (
      <View
        layout={{
          height: 74,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
        }}
        style={{
          background: entry.active ? tonal : 'transparent',
        }}
      >
        <Pressable
          onPress={entry.onPlay}
          layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <View
            layout={{
              width: 88,
              height: 50,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            style={{ background: elevated, cornerRadius: 8 }}
          >
            {entry.stillPath ? (
              <ArtworkImage url={posterUrl(entry.stillPath, 'w300')} obscured={entry.obscured} />
            ) : (
              <Icon source={filmIcon} size={18} color={muted} />
            )}
          </View>
          <View layout={{ flex: 1, gap: 2 }}>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text weight="bold" fontSize={12} color={entry.active ? ink : muted}>
                {`S${entry.season} · E${entry.episode}`}
              </Text>
              {entry.active ? (
                <View
                  layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
                  style={{ background: ink, cornerRadius: 6 }}
                >
                  <Text weight="bold" fontSize={9} color="#181818">
                    NOW PLAYING
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              weight={entry.active ? 'bold' : 'medium'}
              fontSize={14}
              numberOfLines={1}
              color={ink}
            >
              {entry.obscured ? `Episode ${entry.episode}` : entry.name}
            </Text>
            {entry.runtime > 0 ? (
              <Text weight="regular" fontSize={11} color={muted}>
                {timeLabel(entry.runtime * 60)}
              </Text>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          onPress={entry.onToggleWatched}
          layout={{
            width: 42,
            height: 42,
            alignItems: 'center',
            justifyContent: 'center',
            marginLeft: 6,
          }}
          style={{
            background: entry.isWatched || entry.active ? tonal : elevated,
            cornerRadius: 999,
          }}
        >
          <Icon source={eyeIcon} size={16} color={entry.isWatched || entry.active ? ink : muted} />
        </Pressable>
      </View>
    )
  },
  empty: ({ item }) => (
    <Text
      weight="regular"
      fontSize={13}
      color={muted}
      layout={{ paddingHorizontal: 20, paddingVertical: 14 }}
    >
      {item.data.message}
    </Text>
  ),
}

function createDrawerSource() {
  return new ListDataSource<DrawerCellTypes>({
    isContentEqualByType: {
      episode: (a, b) =>
        a.data.id === b.data.id &&
        a.data.name === b.data.name &&
        a.data.season === b.data.season &&
        a.data.episode === b.data.episode &&
        a.data.runtime === b.data.runtime &&
        a.data.stillPath === b.data.stillPath &&
        a.data.obscured === b.data.obscured &&
        a.data.active === b.data.active &&
        a.data.isWatched === b.data.isWatched,
      empty: (a, b) => a.data.message === b.data.message,
    },
  })
}

type PlayerProps = { route: { params: RootStackParamList['Player'] } }

export function PlayerScreen(props: PlayerProps) {
  return (
    <ColorContext.Provider value={palettes.dark}>
      <PlayerContent {...props} />
    </ColorContext.Provider>
  )
}

function PlayerContent({ route }: PlayerProps) {
  const isDirect = Boolean(route.params.direct)
  const [title, setTitle] = useState<Title | undefined>(() => {
    const { id, offline, direct } = route.params
    if (!offline && !direct) return getTitle(id)
    const name = direct ? direct.name?.trim() || directVideoName(direct.url) : offline!.name
    const filePath = direct ? direct.url : offline!.uri
    return {
      id,
      name,
      filePath,
      source: 'local',
      kind: 'movie',
      tmdbId: 0,
      year: 0,
      rating: 0,
      certification: '',
      runtime: 0,
      genres: [],
      overview: '',
      posterPath: '',
      director: '',
      cast: [],
      country: '',
      addedAt: 0,
      collectionIds: [],
    }
  })
  const controller = useContext(ViewControllerContext)
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const {
    preferences,
    online,
    setPreference,
    serverSession,
    serverStatus,
    pebbly,
    offlineDownloads,
    offlineDownloadsLoaded,
    syncServerProgress,
    syncServerTitleDetail,
    resolveServerTitle,
  } = useApp()
  const { progressFor, setProgress, isEpisodeWatched } = usePlaybackProgress()
  const protect = useLabEnabled('spoilers')
  const playbackOwner = useRef({ serverSession, token: pebbly.token, url: pebbly.url })
  const entry = !isDirect && title ? progressFor(title.id) : undefined
  const initialSeason = route.params.season ?? entry?.season ?? title?.seasons?.[0]?.number ?? 1
  const initialEp =
    route.params.episode ??
    entry?.episode ??
    (title ? episodesFor(title, initialSeason)[0]?.episode : undefined) ??
    1
  const [season, setSeason] = useState(initialSeason)
  const [episode, setEpisode] = useState(initialEp)
  const resumable = entry && entry.duration > 0 && entry.position / entry.duration < 0.95
  const [initial] = useState(() =>
    resumable &&
    (title?.kind === 'movie' || (entry.season === initialSeason && entry.episode === initialEp))
      ? Math.min(entry.position, entry.duration)
      : 0,
  )
  const [duration, setDuration] = useState((title?.runtime ?? 0) * 60)
  const [restartPrompt, setRestartPrompt] = useState(initial > 15)
  const [playing, setPlaying] = useState(true)
  const [inPictureInPicture, setInPictureInPicture] = useState(false)
  const [speed, setSpeedState] = useState(preferences.playbackRate || 1)
  const mutedRef = useRef(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolumeState] = useState(() =>
    Math.max(0, Math.min(100, readJson<number>(volumeKey, 100))),
  )
  const speedRef = useRef(speed)
  speedRef.current = speed
  const setSpeed = useCallback(
    (value: number) => {
      setSpeedState(value)
      setPreference('playbackRate', value)
    },
    [setPreference],
  )

  const [controlsVisible, setControlsVisible] = useState(true)
  const controlsVisibleRef = useRef(controlsVisible)
  controlsVisibleRef.current = controlsVisible
  const lastInteractionRef = useRef(Date.now())
  const volumeHover = useVolumeHover()
  const volumeOpen = volumeHover.open

  const [locked, setLocked] = useState(false)
  const [unlockHint, setUnlockHint] = useState(false)
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [drawer, setDrawer] = useState<Drawer>(null)
  const [mountedDrawer, setMountedDrawer] = useState<Drawer>(null)
  const [picker, setPicker] = useState<PlayerMenuPage | null>(null)
  const [subtitlePosition, setSubtitlePosition] = useState(() =>
    Math.max(0, Math.min(90, readJson<number>(subtitleKey, desktop ? 0 : 8))),
  )
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStylePreset>(() =>
    normalizeSubtitleStyle(readJson<string>(subtitleStyleKey, 'default')),
  )
  const [subtitleSize, setSubtitleSize] = useState(() =>
    normalizeSubtitleSize(readJson<number>(subtitleSizeKey, 100)),
  )
  const [secondaryPosition, setSecondaryPosition] = useState(() =>
    Math.max(0, Math.min(90, readJson<number>(secondaryPositionKey, desktop ? 0 : 8))),
  )
  const [secondaryStyle, setSecondaryStyle] = useState(() =>
    normalizeSubtitleStyle(readJson<string>('player.secondaryStyle', 'default')),
  )
  const [secondarySize, setSecondarySize] = useState(() =>
    normalizeSubtitleSize(readJson<number>('player.secondarySizePercent', 100)),
  )
  const [editingSecondary, setEditingSecondary] = useState(false)
  const [editingPosition, setEditingPosition] = useState(false)
  const subtitleDelayKey = !isDirect && title
    ? title.kind === 'series'
      ? `${title.id}:s${season}:e${episode}`
      : title.id
    : ''
  const [subtitleDelay, setSubtitleDelay] = useState(0)
  useEffect(() => {
    if (!subtitleDelayKey) {
      setSubtitleDelay(0)
      return
    }
    const saved = readJson<Record<string, number>>('player.subtitleDelay.v1', {})
    const value = saved[subtitleDelayKey]
    setSubtitleDelay(
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(-60, Math.min(60, Math.round(value * 10) / 10))
        : 0,
    )
  }, [subtitleDelayKey])
  const updateSubtitleDelay = useCallback(
    (seconds: number) => {
      const clamped = Math.max(-60, Math.min(60, Math.round(seconds * 10) / 10))
      const normalized = Object.is(clamped, -0) ? 0 : clamped
      setSubtitleDelay(normalized)
      if (!subtitleDelayKey) return
      const saved = readJson<Record<string, number>>('player.subtitleDelay.v1', {})
      if (normalized === 0) delete saved[subtitleDelayKey]
      else saved[subtitleDelayKey] = normalized
      writeJson('player.subtitleDelay.v1', saved)
    },
    [subtitleDelayKey],
  )
  const unseekable = useRef(false)
  const [audioPanel, setAudioPanel] = useState(false)

  const [fitMode, setFitMode] = useState<(typeof fitModes)[number]>('contain')
  const [fitToast, setFitToast] = useState<string | null>(null)
  const fitToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showFitToast = useCallback((label: string) => {
    setFitToast(label)
    if (fitToastTimerRef.current) clearTimeout(fitToastTimerRef.current)
    fitToastTimerRef.current = setTimeout(() => setFitToast(null), 1800)
  }, [])

  const [boosting, setBoosting] = useState(false)
  const [seekNotice, setSeekNotice] = useState<number | null>(null)
  const seekNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seekBurstAccumRef = useRef(0)

  const [scrubbing, setScrubbing] = useState(false)
  const scrubPreviewRef = useRef<ScrubPreviewHandle>(null)
  const scrubbingRef = useRef(false)
  const lastPreview = useRef(0)
  const fullscreenRef = useRef(false)
  const [ended, setEnded] = useState(false)
  const endedRef = useRef(ended)
  endedRef.current = ended
  const [countdown, setCountdown] = useState(AUTO_NEXT_COUNTDOWN_SECONDS)
  const [autoNextCancelled, setAutoNextCancelled] = useState(false)
  const [sleepChoice, setSleepChoice] = useState<SleepChoice>('off')
  const [noticeMessage, setNoticeMessage] = useState('')
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [viewportWidth, setViewportWidth] = useState(() => controller?.view.getFrame().width || 800)
  const [viewportHeight, setViewportHeight] = useState(
    () => controller?.view.getFrame().height || 400,
  )

  const motionAllowed = useContext(MotionAllowed)
  const motionAllowedRef = useRef(motionAllowed)
  motionAllowedRef.current = motionAllowed
  const drawerScrim = useRef<ViewRef>(null)
  const drawerPanel = useRef<ViewRef>(null)
  const drawerScrimAnim = useRef<Animator | null>(null)
  const drawerPanelAnim = useRef<Animator | null>(null)
  const drawerTokenRef = useRef(0)
  const drawerCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const drawerFrameRef = useRef<number | null>(null)
  const drawerWasMounted = useRef(false)
  const leftInset = desktop ? 0 : insets.left
  const rightInset = desktop ? 0 : insets.right
  const safeWidth = Math.max(0, viewportWidth - leftInset - rightInset)
  const drawerWidth = Math.min(safeWidth, 560, Math.max(360, Math.round(viewportWidth * 0.46))) + rightInset
  const drawerOpenRef = useRef(Boolean(drawer))
  drawerOpenRef.current = Boolean(drawer)
  const drawerWidthRef = useRef(drawerWidth)
  drawerWidthRef.current = drawerWidth
  const drawerDismissRef = useRef<() => void>(() => {})

  const [watched, setWatched] = useState<string[]>([])
  const [drawerSource] = useState(createDrawerSource)
  const drawerActionsRef = useRef({
    selectSeason: (_s: number) => {},
    startEpisode: (_s: number, _e: number) => {},
    toggleWatched: (_id: string) => {},
  })
  const timelineRef = useRef<PlayerTimelineHandle>(null)
  const positionRef = useRef(initial)
  const durationRef = useRef(duration)
  const playingRef = useRef(playing)
  durationRef.current = duration
  playingRef.current = playing
  const startAt = useRef(initial || undefined)
  const firstServerLoad = useRef(true)
  // A later connectivity change must not reopen a playing file.
  const canCheckHandoff = useRef(online && serverStatus === 'connected').current
  const firstTarget = useRef(!entry?.season && !entry?.episode)
  const video = useMemo(() => new FluxVideo(), [])
  const mediaTitle = title?.kind === 'series' ? `${title.name} · S${season} E${episode}` : title?.name
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const options = JSON.stringify({ ...JSON.parse(pipControls), mediaTitle })
    video.configureBackgroundPlayback(preferences.backgroundPlay, options, (event) => {
      if (event === 'playing') {
        setEnded(false)
        setPlaying(true)
        return
      }
      if (event === 'paused') {
        setPlaying(false)
        if (endedRef.current) setAutoNextCancelled(true)
        return
      }
      setInPictureInPicture(event === 'entered')
      if (event === 'entered') {
        setEditingPosition(false)
        setDrawer(null)
        setPicker(null)
        setAudioPanel(false)
        setControlsVisible(false)
      }
    })
  }, [video, preferences.backgroundPlay, mediaTitle])
  const backFromAudio = useCallback(() => {
    if (editingPosition) setEditingPosition(false)
    else setAudioPanel(false)
  }, [editingPosition])
  const playerLayout = usePlayerLayout(video, audioPanel ? backFromAudio : undefined)
  const closePlayer = playerLayout.close
  const close = useCallback(() => {
    video.pause()
    closePlayer()
  }, [video, closePlayer])
  const [drawerSeason, setDrawerSeason] = useState(season)
  const seasonTrigger = useRef<ViewRef>(null)
  const [seasonMenu, setSeasonMenu] = useState<MenuAnchor | null>(null)
  const [tracks, setTracks] = useState<Tracks>({})
  const handledTracks = useRef(new Set<string>())
  const lastSubtitle = useRef<SavedTrack>(undefined)
  const seasonTracksRef = useRef<Record<string, SeasonTrackChoice> | null>(null)
  if (!seasonTracksRef.current) {
    seasonTracksRef.current = readJson<Record<string, SeasonTrackChoice>>(seasonTracksKey, {})
  }
  const seasonKeyRef = useRef<string | undefined>(undefined)
  seasonKeyRef.current = title?.kind === 'series' ? seasonTrackKey(title.id, season) : undefined
  const [stream, setStream] = useState<PlaybackSource & { resume?: Promise<number> }>()
  const activeStream = useRef<PlaybackSource | undefined>(undefined)
  const lastProgressSave = useRef(0)
  const lastServerSync = useRef(0)
  const lastSyncedPosition = useRef<number | undefined>(undefined)
  const [sourceError, setSourceError] = useState('')
  const [sourceAttempt, setSourceAttempt] = useState(0)
  const [serverFileId, setServerFileId] = useState<number | undefined>(
    title?.server?.fileId ?? title?.server?.playFileId ?? undefined,
  )
  const [serverPlayback, setServerPlayback] = useState<ServerPlayback>()
  const [mediaReady, setMediaReady] = useState(false)
  const [skipMarkers, setSkipMarkers] = useState<SkipMarkers | null>(null)
  const [skipSeriesKey, setSkipSeriesKey] = useState('')
  const [skipBehavior, setSkipBehavior] = useState<SkipBehaviorMap>({})
  const [activeSkip, setActiveSkip] = useState<SkipMarkerKind | null>(null)
  const [autoSkipCountdown, setAutoSkipCountdown] = useState<{
    kind: LearnedSkipKind
    end: number
  } | null>(null)
  const checkedMarkers = useMemo(
    () => validatedSkipMarkers(skipMarkers, mediaReady ? duration : null),
    [skipMarkers, mediaReady, duration],
  )
  const skippedRef = useRef(new Set<SkipMarkerKind>())
  const enteredSegmentsRef = useRef<
    Partial<Record<LearnedSkipKind, { enteredAt: number; enteredPos: number }>>
  >({})
  const skipBehaviorRef = useRef(skipBehavior)
  skipBehaviorRef.current = skipBehavior

  const isServerTitle = title?.source === 'server'
  const markerKind = title?.kind
  const markerTmdbId = title?.tmdbId
  const markerFileId =
    markerKind === 'series'
      ? (title?.onlineEpisodes?.[season]?.find((item) => item.episode === episode)?.fileId ??
        undefined)
      : serverFileId
  useEffect(() => {
    let active = true
    skippedRef.current.clear()
    enteredSegmentsRef.current = {}
    setActiveSkip(null)
    setAutoSkipCountdown(null)
    setSkipMarkers(null)
    setSkipSeriesKey('')
    setSkipBehavior({})
    if (preferences.skipMarkers !== 'off' && markerKind) {
      void loadSkipMarkers(
        markerKind,
        markerTmdbId ?? 0,
        season,
        episode,
        isServerTitle ? serverSession : null,
        isServerTitle ? markerFileId : undefined,
        title?.id,
      )
        .then((loaded) => {
          if (!active || !loaded) return
          setSkipMarkers(loaded.markers)
          setSkipSeriesKey(loaded.seriesKey)
          setSkipBehavior(loaded.behavior)
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [
    preferences.skipMarkers,
    markerKind,
    markerTmdbId,
    season,
    episode,
    isServerTitle,
    serverSession,
    markerFileId,
    title?.id,
  ])

  const recordSkipAction = useCallback(
    (kind: LearnedSkipKind, action: SkipBehaviorAction) => {
      setSkipBehavior((prev) => ({
        ...prev,
        [kind]: applySkipBehavior(prev[kind], action),
      }))
      void reportSkipBehavior(
        skipSeriesKey,
        kind,
        action,
        isServerTitle ? serverSession : null,
        isServerTitle ? markerFileId : undefined,
      )
        .then((saved) => {
          setSkipBehavior((prev) => ({ ...prev, [kind]: saved }))
        })
        .catch(() => {})
    },
    [isServerTitle, markerFileId, serverSession, skipSeriesKey],
  )
  const recordSkipActionRef = useRef(recordSkipAction)
  recordSkipActionRef.current = recordSkipAction

  const loadedTitle = useRef(title)
  const nextEpisode = useMemo(() => {
    if (!title || title.kind !== 'series') return null
    return nextLibraryEpisode(title, season, episode)
  }, [title, season, episode])
  const advanceRef = useRef<(() => void) | null>(null)

  const showStatusNotice = useCallback((msg: string) => {
    setNoticeMessage(msg)
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setNoticeMessage(''), 4000)
  }, [])

  const touchControls = useCallback(() => {
    lastInteractionRef.current = Date.now()
  }, [])

  const revealControls = useCallback(() => {
    lastInteractionRef.current = Date.now()
    setControlsVisible(true)
  }, [])

  const toggleControls = useCallback(() => {
    lastInteractionRef.current = Date.now()
    setControlsVisible((current) => !current)
  }, [])

  useEffect(() => {
    if (!controller) return
    const syncSize = () => {
      const frame = controller.view.getFrame()
      if (frame.width > 0) setViewportWidth(frame.width)
      if (frame.height > 0) setViewportHeight(frame.height)
    }
    syncSize()
    const sub = controller.addOnSizeChangedListener((next) => {
      if (next.width > 0) setViewportWidth(next.width)
      if (next.height > 0) setViewportHeight(next.height)
    })
    return () => sub.remove()
  }, [controller])

  useEffect(() => {
    const timer = setInterval(() => {
      if (
        playing &&
        mediaReady &&
        !drawer &&
        !picker &&
        !audioPanel &&
        !volumeOpen &&
        !scrubbing &&
        !ended &&
        !sourceError &&
        Date.now() - lastInteractionRef.current > AUTO_HIDE_MS
      ) {
        setControlsVisible(false)
      }
    }, 500)
    return () => clearInterval(timer)
  }, [playing, mediaReady, drawer, picker, audioPanel, volumeOpen, scrubbing, ended, sourceError])

  useEffect(() => {
    if (!restartPrompt || !mediaReady || sourceError || ended) return
    const timer = setTimeout(() => setRestartPrompt(false), RESTART_PROMPT_MS)
    return () => clearTimeout(timer)
  }, [restartPrompt, mediaReady, sourceError, ended])

  const downloadOwner = serverSession
    ? { serverId: serverSession.serverId, userId: serverSession.user.id }
    : null
  const offlineUri = offlineUriFor(offlineDownloads, title, season, episode, downloadOwner)

  const inputTitle = useRef(title).current
  useEffect(() => {
    const title = inputTitle ?? getTitle(route.params.id)
    setMediaReady(false)
    setStream(undefined)
    setServerPlayback(undefined)
    setSourceError('')
    if (!title) {
      setSourceError('This title could not be opened.')
      return
    }
    if (!inputTitle) setTitle(title)
    if (route.params.direct) {
      const valid = parseDirectVideoUrl(route.params.direct.url, true)
      if (!valid) {
        setSourceError('This video link is invalid.')
        return
      }
      setStream({ kind: 'direct', url: valid, headers: {}, startAt: startAt.current ?? 0 })
      setSourceError('')
      return
    }
    if (offlineUri) {
      setStream({ kind: 'local', url: offlineUri, headers: {}, startAt: startAt.current ?? 0 })
      setSourceError('')
      return
    }
    if (!offlineDownloadsLoaded && title.source !== 'local') {
      return
    }
    if (title.source !== 'server') {
      const url = playbackSource(title, season, episode)
      if (!url) {
        setStream(undefined)
        setSourceError('This video file is unavailable.')
        return
      }
      const matched =
        canCheckHandoff &&
        labEnabled('handoff') &&
        firstServerLoad.current &&
        serverSession &&
        serverSession === playbackOwner.current.serverSession
          ? resolveServerTitle(title.id)
          : undefined
      firstServerLoad.current = false
      const watch = matched && serverSession
        ? loadServerWatch(
            serverSession,
            matched,
            title.kind === 'series' ? season : undefined,
            title.kind === 'series' ? episode : undefined,
          )
        : undefined
      setStream(localPlayback(url, startAt.current ?? 0, watch))
      return
    }
    if (!serverSession || serverSession !== playbackOwner.current.serverSession) {
      setSourceError('Connect to Flux Server to play this title.')
      return
    }
    let live = true
    const timeout = setTimeout(() => {
      live = false
      setSourceError('The server took too long to open this video.')
    }, 20_000)
    void (async () => {
      let current = loadedTitle.current ?? title
      const entry =
        current.kind === 'series'
          ? episodesFor(current, season).find((value) => value.episode === episode)
          : undefined
      if (current.kind === 'series' && !entry?.fileId) {
        current = await loadServerDetail(serverSession, current)
        if (!live) return
        syncServerTitleDetail(current)
        loadedTitle.current = current
        setTitle(current)
      }
      let targetSeason = season
      let targetEpisode = episode
      if (
        current.kind === 'series' &&
        route.params.season == null &&
        route.params.episode == null &&
        firstTarget.current
      ) {
        const first = (current.seasons ?? [])
          .flatMap((item) => episodesFor(current, item.number))
          .find((item) => item.fileId)
        if (first) {
          targetSeason = first.season
          targetEpisode = first.episode
        }
      }
      firstTarget.current = false
      if (targetSeason !== season || targetEpisode !== episode) {
        setSeason(targetSeason)
        setEpisode(targetEpisode)
        return
      }
      const playback = await loadServerPlayback(serverSession, current, season, episode)
      if (!live) return
      // The play request has a fresher checkpoint than the cached Home card.
      if (labEnabled('handoff') && firstServerLoad.current) {
        startAt.current = playback.position
        setRestartPrompt(playback.position > 15)
      }
      firstServerLoad.current = false
      setServerPlayback(playback)
      setStream({
        kind: 'original',
        url: playback.url,
        headers: playback.headers,
        startAt: startAt.current ?? playback.position,
      })
      setServerFileId(playback.fileId)
      if (playback.duration > 0) setDuration(playback.duration)
    })()
      .catch((error) => {
        if (live)
          setSourceError(error instanceof Error ? error.message : 'This title could not be opened.')
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      live = false
      clearTimeout(timeout)
    }
  }, [
    inputTitle,
    canCheckHandoff,
    route.params.id,
    route.params.season,
    route.params.episode,
    route.params.direct,
    season,
    episode,
    serverSession,
    sourceAttempt,
    offlineUri,
    offlineDownloadsLoaded,
    resolveServerTitle,
  ])

  useEffect(() => {
    if (!stream) return
    let live = true
    let ready = false
    unseekable.current = false
    positionRef.current = stream.startAt
    lastProgressSave.current = 0
    lastServerSync.current = 0
    lastSyncedPosition.current = undefined
    timelineRef.current?.syncPosition(stream.startAt, durationRef.current)
    setMediaReady(false)
    setSourceError('')
    setEnded(false)
    setRestartPrompt(false)
    setAutoNextCancelled(false)
    setCountdown(AUTO_NEXT_COUNTDOWN_SECONDS)
    handledTracks.current.clear()
    const applyDefaults = () => {
      const loaded = playerTracks(video.getTracks())
      let changed = false
      const seasonChoice = seasonKeyRef.current
        ? seasonTracksRef.current?.[seasonKeyRef.current]
        : undefined
      for (const kind of ['audio', 'text', 'secondary'] as const) {
        if (kind === 'secondary' && ((Platform.OS !== 'android' && !desktop) || !seasonChoice?.secondary))
          continue
        if (handledTracks.current.has(kind) || !loaded[kind].length) continue
        const saved = seasonChoice?.[kind]
        const index = saved
          ? matchSavedTrack(loaded[kind], saved)
          : kind === 'audio'
            ? preferredTrack(loaded.audio, preferences.audioLanguage)
            : preferredTrack(loaded.text, preferences.subtitleLanguage, preferences.autoSubtitles)
        if (index === undefined) {
          // Keep listening for late tracks without showing a different subtitle language.
          const suppressSubtitle =
            kind === 'text' &&
            (saved ? !('off' in saved) : preferences.subtitleLanguage !== 'File default')
          if (suppressSubtitle && loaded.text.some((track) => track.selected)) {
            video.selectTrack('text', -1)
            changed = true
          }
          continue
        }
        handledTracks.current.add(kind)
        if (!loaded[kind][index]?.selected) {
          video.selectTrack(kind, index)
          changed = true
        }
      }
      setTracks(changed ? playerTracks(video.getTracks()) : loaded)
    }
    const fallback =
      serverPlayback && (stream.kind === 'original' || stream.kind === 'prepared')
        ? stream.kind === 'original' && serverPlayback.preparedUrl
          ? { kind: 'prepared' as const, url: serverPlayback.preparedUrl }
          : {
              kind: 'live' as const,
              url: serverPlayback.conversionUrl,
              quality: mobileFallbackQuality(serverPlayback.qualities.map(({ id }) => id)),
            }
        : null
    const fail = (message: string) => {
      if (!live) return
      live = false
      clearTimeout(timeout)
      if (fallback) {
        setStream({
          ...fallback,
          headers: stream.headers,
          startAt: sharedStart(fallback.kind, positionRef.current),
        })
        return
      }
      video.pause()
      setSourceError(message)
    }
    let timeout = setTimeout(
      () => fail('This video took too long to open.'),
      fallback ? 8_000 : 20_000,
    )
    try {
      const request = playbackRequest(stream)
      video.load(
        request.url,
        JSON.stringify(stream.headers),
        request.startAt,
        speedRef.current,
        mutedRef.current,
        Boolean(stream.resume) || !playingRef.current,
        (state) => {
          if (!live) return
          if (state === 'tracks') {
            applyDefaults()
            return
          }
          if (state === 'fullscreen' || state === 'windowed') {
            fullscreenRef.current = state === 'fullscreen'
          } else if (state === 'unsupported' && fallback) {
            fail('This device can’t play one of the audio or video tracks.')
          } else if (state === 'unseekable' && fallback) {
            fail('Seeking is unavailable for this video.')
          } else if (state === 'ready' || state === 'unseekable' || state === 'unsupported') {
            unseekable.current = state === 'unseekable' && stream.kind !== 'live'
            if (!ready && state === 'unsupported')
              showStatusNotice('This device can’t play one of the audio or video tracks.')
            clearTimeout(timeout)
            if (ready) return
            ready = true
            applyDefaults()
            if (stream.resume) {
              void stream.resume.then((position) => {
                if (!live) return
                if (position !== stream.startAt && !unseekable.current) {
                  video.seekTo(position)
                  positionRef.current = position
                  startAt.current = position
                  setRestartPrompt(position > 15)
                }
                activeStream.current = stream
                setMediaReady(true)
                if (playingRef.current) video.play()
              }).catch(() => fail('Couldn’t resume this video.'))
            } else {
              activeStream.current = stream
              setMediaReady(true)
            }
          } else if (state === 'buffering' && ready && fallback) {
            clearTimeout(timeout)
            timeout = setTimeout(() => fail('Playback stalled.'), 8_000)
          } else if (state === 'error') {
            fail('Couldn’t play this video. The file may be missing or unsupported.')
          }
        },
      )
    } catch {
      fail('Couldn’t play this video. The file may be missing or unsupported.')
    }
    return () => {
      live = false
      activeStream.current = undefined
      clearTimeout(timeout)
    }
  }, [video, stream, serverPlayback, showStatusNotice])

  const sleepChoiceRef = useRef(sleepChoice)
  sleepChoiceRef.current = sleepChoice

  useEffect(() => {
    const progressSub = video.addOnProgressListener((position, nativeDuration) => {
      const source = activeStream.current
      if (!source || scrubbingRef.current) return
      const { position: next, duration: total } = playbackClock(
        source,
        position,
        nativeDuration,
        durationRef.current,
      )
      positionRef.current = next
      if (total > 0) {
        if (Math.abs(total - durationRef.current) > 0.5) {
          durationRef.current = total
          setDuration(total)
        }
      }
      timelineRef.current?.syncPosition(next, total > 0 ? total : durationRef.current)
      if (playingRef.current && next > 0 && total > 0) {
        const now = Date.now()
        const handoff = labEnabled('handoff')
        if (now - lastProgressSave.current >= (handoff ? 3000 : 4000)) {
          saveRef.current(handoff || now - lastServerSync.current >= 12_000)
        }
      }
      const rawKind =
        total > 0 && preferences.skipMarkers !== 'off'
          ? (['recap', 'intro', 'outro'] as const).find((entry) => {
              const marker = checkedMarkers[entry]
              return (
                marker &&
                next >= marker.start &&
                marker.end > marker.start &&
                next < marker.end &&
                marker.end <= total
              )
            })
          : undefined
      const kind = rawKind && !skippedRef.current.has(rawKind) ? rawKind : undefined
      for (const learned of ['intro', 'recap'] as const) {
        if (kind === learned) {
          if (!enteredSegmentsRef.current[learned] && playingRef.current) {
            enteredSegmentsRef.current[learned] = { enteredAt: Date.now(), enteredPos: next }
          }
        } else {
          const entered = enteredSegmentsRef.current[learned]
          if (entered) {
            delete enteredSegmentsRef.current[learned]
            const autoArmed =
              preferences.skipMarkers === 'automatic' ||
              Boolean(skipBehaviorRef.current[learned]?.autoSkip)
            if (
              !skippedRef.current.has(learned) &&
              !autoArmed &&
              Date.now() - entered.enteredAt >= 4000 &&
              next - entered.enteredPos >= 3
            ) {
              recordSkipActionRef.current(learned, 'watch')
            }
          }
        }
      }
      setActiveSkip(kind ?? null)
    })
    const endedSub = video.addOnEndedListener(() => {
      if (activeStream.current && durationRef.current > 0) {
        positionRef.current = durationRef.current
        saveRef.current()
      }
      setPlaying(false)
      if (sleepChoiceRef.current === 'end') {
        setSleepChoice('off')
        setAutoNextCancelled(true)
        setEnded(true)
        showStatusNotice('Sleep timer ended.')
        return
      }
      setCountdown(AUTO_NEXT_COUNTDOWN_SECONDS)
      setEnded(true)
    })
    return () => {
      progressSub.remove()
      endedSub.remove()
    }
  }, [video, showStatusNotice, preferences.skipMarkers, checkedMarkers])

  useEffect(() => {
    if (
      !ended ||
      !preferences.autoNext ||
      autoNextCancelled ||
      sleepChoice === 'end' ||
      !nextEpisode
    )
      return
    const timer = setTimeout(() => {
      if (countdown <= 1) advanceRef.current?.()
      else setCountdown((value) => value - 1)
    }, 1000)
    return () => clearTimeout(timer)
  }, [ended, preferences.autoNext, autoNextCancelled, sleepChoice, nextEpisode, countdown])

  useEffect(() => {
    if (typeof sleepChoice !== 'number') return
    const timer = setTimeout(() => {
      setPlaying(false)
      setAutoNextCancelled(true)
      setSleepChoice('off')
      showStatusNotice('Sleep timer ended.')
    }, sleepChoice * 60_000)
    return () => clearTimeout(timer)
  }, [sleepChoice, showStatusNotice])

  useEffect(() => {
    if (playing) {
      video.play()
    } else {
      video.pause()
      saveRef.current()
    }
  }, [video, playing])

  useEffect(() => {
    void video.setRate(boosting ? 2 : speed)
  }, [video, speed, boosting])

  useEffect(() => {
    void video.setResizeMode(fitMode)
  }, [video, fitMode])

  useEffect(() => {
    if (Platform.OS === 'android') video.setSubtitlePosition(subtitlePosition)
    // Lift captions above the transport while it shows.
    else if (desktop)
      video.setSubtitlePosition(Math.max(controlsVisible ? 16 : 0, subtitlePosition))
  }, [video, subtitlePosition, controlsVisible, mediaReady])

  useEffect(() => {
    if ((Platform.OS === 'android' || desktop) && typeof video.setSubtitleDelay === 'function') {
      video.setSubtitleDelay(subtitleDelay)
    }
  }, [video, subtitleDelay, stream])

  useEffect(() => {
    if (Platform.OS === 'android') video.setSubtitleStyle(androidCaption(subtitleStyle), subtitleSize)
    else if (desktop) video.setSubtitleStyle(subtitleStyle, subtitleSize)
  }, [video, subtitleStyle, subtitleSize, mediaReady])

  useEffect(() => {
    if (Platform.OS === 'android')
      video.setSecondarySubtitleStyle(secondaryPosition, androidCaption(secondaryStyle), secondarySize)
    else if (desktop) video.setSecondarySubtitleStyle(secondaryPosition, subtitleStyle, subtitleSize)
  }, [video, secondaryPosition, secondaryStyle, secondarySize, subtitleStyle, subtitleSize, mediaReady])

  const zoomEnabled =
    mediaReady && !locked && !picker && !drawer && !audioPanel && !inPictureInPicture
  useEffect(() => {
    if (Platform.OS !== 'android') return
    video.setZoomEnabled(zoomEnabled)
    video.setSubtitlePreview(editingPosition)
  }, [video, zoomEnabled, editingPosition])

  const saveProgress = (sync = true) => {
    if (
      isDirect ||
      !title ||
      !activeStream.current ||
      activeStream.current !== stream ||
      positionRef.current <= 0 ||
      durationRef.current <= 0
    )
      return
    const next = {
      position: positionRef.current,
      duration: durationRef.current,
      season: title.kind === 'series' ? season : undefined,
      episode: title.kind === 'series' ? episode : undefined,
    }
    const owner = playbackOwner.current
    if (title.source === 'server' && owner.serverSession !== serverSession) return
    // Closing a paused phone after resuming on TV must not replay the old checkpoint.
    if (labEnabled('handoff') && lastSyncedPosition.current === next.position) return
    lastProgressSave.current = Date.now()
    setProgress(title.id, next)
    if (
      sync &&
      owner.serverSession === serverSession &&
      (title.source === 'server' || (owner.token === pebbly.token && owner.url === pebbly.url))
    ) {
      lastServerSync.current = lastProgressSave.current
      lastSyncedPosition.current = next.position
      syncServerProgress(title.id, next, serverPlayback?.itemId)
    }
  }

  const saveRef = useRef(saveProgress)
  saveRef.current = saveProgress
  // Save while the active stream still exists, before the playback effects clean up.
  useLayoutEffect(() => () => saveRef.current(), [])
  useEffect(() => () => video.releasePlayback(), [video])

  useEffect(() => {
    if (!audioPanel || editingPosition) return
    const refresh = () => setTracks(playerTracks(video.getTracks()))
    refresh()
    const interval = setInterval(refresh, 500)
    return () => clearInterval(interval)
  }, [audioPanel, editingPosition, video])

  useEffect(() => {
    const token = ++drawerTokenRef.current
    drawerScrimAnim.current?.stopAnimation(true)
    drawerScrimAnim.current = null
    drawerPanelAnim.current?.stopAnimation(true)
    drawerPanelAnim.current = null
    if (drawerCloseTimerRef.current !== null) {
      clearTimeout(drawerCloseTimerRef.current)
      drawerCloseTimerRef.current = null
    }
    if (drawerFrameRef.current !== null) {
      cancelAnimationFrame(drawerFrameRef.current)
      drawerFrameRef.current = null
    }

    if (drawer) {
      if (mountedDrawer !== drawer) {
        if (!mountedDrawer) drawerWasMounted.current = false
        setMountedDrawer(drawer)
        if (!mountedDrawer) return
      }
      const scrim = drawerScrim.current
      const panel = drawerPanel.current
      if (!scrim || !panel) return

      const animateIn = () => {
        if (drawerTokenRef.current !== token) return
        if (!motionAllowedRef.current) {
          drawerWasMounted.current = true
          scrim.opacity = 1
          panel.setTranslation(0, 0, 0)
          panel.opacity = 1
          return
        }
        if (!drawerWasMounted.current) {
          drawerWasMounted.current = true
          scrim.opacity = 0
          panel.setTranslation(drawerWidth, 0, 0)
          panel.opacity = 1
        }
        const nextScrim = scrim.animate(0.16, AnimationCurve.EaseOut, () => {
          scrim.opacity = 1
        })
        const nextPanel = panel.animate(0.22, AnimationCurve.EaseOut, () => {
          panel.setTranslation(0, 0, 0)
          panel.opacity = 1
        })
        drawerScrimAnim.current = nextScrim
        drawerPanelAnim.current = nextPanel
        nextScrim.startAnimation()
        nextPanel.startAnimation()
      }

      if (drawerWasMounted.current || !motionAllowedRef.current) {
        animateIn()
      } else {
        scrim.opacity = 0
        panel.opacity = 0
        drawerFrameRef.current = requestAnimationFrame(animateIn)
      }
      return
    }

    if (!mountedDrawer) {
      drawerWasMounted.current = false
      return
    }
    const scrim = drawerScrim.current
    const panel = drawerPanel.current
    if (!motionAllowedRef.current) {
      if (scrim) scrim.opacity = 0
      if (panel) panel.setTranslation(drawerWidth, 0, 0)
      drawerWasMounted.current = false
      setMountedDrawer(null)
      return
    }
    if (scrim) {
      const nextScrim = scrim.animate(0.16, AnimationCurve.EaseOut, () => {
        scrim.opacity = 0
      })
      drawerScrimAnim.current = nextScrim
      nextScrim.startAnimation()
    }
    if (panel) {
      const nextPanel = panel.animate(0.2, AnimationCurve.EaseOut, () => {
        panel.setTranslation(drawerWidth, 0, 0)
      })
      drawerPanelAnim.current = nextPanel
      nextPanel.startAnimation()
    }
    drawerCloseTimerRef.current = setTimeout(() => {
      if (drawerTokenRef.current !== token) return
      drawerCloseTimerRef.current = null
      drawerWasMounted.current = false
      setMountedDrawer(null)
    }, 210)
  }, [drawer, mountedDrawer, drawerWidth])

  useEffect(
    () => () => {
      drawerTokenRef.current += 1
      drawerScrimAnim.current?.stopAnimation(true)
      drawerPanelAnim.current?.stopAnimation(true)
      if (drawerCloseTimerRef.current !== null) clearTimeout(drawerCloseTimerRef.current)
      if (drawerFrameRef.current !== null) cancelAnimationFrame(drawerFrameRef.current)
      if (fitToastTimerRef.current !== null) clearTimeout(fitToastTimerRef.current)
      if (seekNoticeTimerRef.current !== null) clearTimeout(seekNoticeTimerRef.current)
      if (unlockTimerRef.current !== null) clearTimeout(unlockTimerRef.current)
      if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current)
      drawerSource.release()
    },
    [drawerSource],
  )

  const seek = useCallback(
    (value: number, exact = false) => {
      const total = durationRef.current
      if (unseekable.current && value > 0) {
        timelineRef.current?.syncPosition(positionRef.current, total)
        showStatusNotice('Seeking is unavailable for this video.')
        return false
      }
      const max = stream?.kind === 'live' ? Math.max(0, total - 0.25) : total
      const target = Math.min(max, Math.max(0, value))
      const next = stream && !exact ? sharedStart(stream.kind, target) : target
      positionRef.current = next
      timelineRef.current?.syncPosition(next, total)
      setEnded(false)
      if (!stream) startAt.current = next
      else if (stream.kind === 'live') setStream({ ...stream, startAt: next })
      else void video.seekTo(next)
      if (labEnabled('handoff') && !playingRef.current) saveRef.current()
      return true
    },
    [stream, video, showStatusNotice],
  )

  const skipSegment = useCallback(
    (kind: SkipMarkerKind) => {
      const marker = checkedMarkers[kind]
      skippedRef.current.add(kind)
      if (isLearnedSkipKind(kind)) {
        delete enteredSegmentsRef.current[kind]
        recordSkipAction(kind, 'skip')
      }
      setAutoSkipCountdown(null)
      setActiveSkip(null)
      if (marker && positionRef.current >= marker.start && positionRef.current < marker.end) {
        seek(marker.end, true)
      }
    },
    [checkedMarkers, recordSkipAction, seek],
  )

  const watchSegment = useCallback(
    (kind: LearnedSkipKind) => {
      skippedRef.current.add(kind)
      delete enteredSegmentsRef.current[kind]
      setAutoSkipCountdown(null)
      setActiveSkip(null)
      recordSkipAction(kind, 'watch')
    },
    [recordSkipAction],
  )

  useEffect(() => {
    if (
      !mediaReady ||
      !activeSkip ||
      preferences.skipMarkers === 'off' ||
      locked ||
      drawer ||
      scrubbing ||
      ended ||
      skippedRef.current.has(activeSkip)
    ) {
      setAutoSkipCountdown((prev) => (prev ? null : prev))
      return
    }
    const marker = checkedMarkers[activeSkip]
    if (!marker || positionRef.current < marker.start || positionRef.current >= marker.end) {
      setAutoSkipCountdown((prev) => (prev ? null : prev))
      return
    }
    if (activeSkip === 'outro') {
      setAutoSkipCountdown((prev) => (prev ? null : prev))
      if (preferences.skipMarkers === 'automatic' && playing) {
        skipSegment(activeSkip)
      }
      return
    }
    const shouldAuto =
      preferences.skipMarkers === 'automatic' || Boolean(skipBehavior[activeSkip]?.autoSkip)
    if (!shouldAuto) {
      setAutoSkipCountdown((prev) => (prev ? null : prev))
      return
    }
    setAutoSkipCountdown((prev) =>
      prev && prev.kind === activeSkip
        ? prev.end === marker.end
          ? prev
          : { ...prev, end: marker.end }
        : { kind: activeSkip, end: marker.end },
    )
  }, [
    activeSkip,
    checkedMarkers,
    drawer,
    ended,
    locked,
    mediaReady,
    playing,
    preferences.skipMarkers,
    scrubbing,
    skipBehavior,
    skipSegment,
  ])

  const seekWithFeedback = useCallback(
    (delta: number) => {
      touchControls()
      triggerHaptic('light')
      if (!seek(positionRef.current + delta)) return
      seekBurstAccumRef.current =
        seekBurstAccumRef.current * delta > 0 ? seekBurstAccumRef.current + delta : delta
      setSeekNotice(seekBurstAccumRef.current)
      if (seekNoticeTimerRef.current) clearTimeout(seekNoticeTimerRef.current)
      seekNoticeTimerRef.current = setTimeout(() => {
        seekBurstAccumRef.current = 0
        setSeekNotice(null)
      }, 900)
    },
    [seek, touchControls],
  )

  const seekByRef = useRef(seekWithFeedback)
  seekByRef.current = seekWithFeedback
  const seekSecondsRef = useRef(preferences.seekSeconds)
  seekSecondsRef.current = preferences.seekSeconds

  const tapStateRef = useRef<{
    previous: { time: number; side: 'left' | 'right' } | null
    timer: ReturnType<typeof setTimeout> | null
    pendingToggle: boolean
    burst: boolean
  }>({ previous: null, timer: null, pendingToggle: false, burst: false })

  const handleVideoTap = useCallback(
    (side: 'left' | 'right') => {
      if (locked || drawer || picker || audioPanel) return
      const now = Date.now()
      const state = tapStateRef.current
      const step = seekSecondsRef.current || 10
      const resetTap = () => {
        if (state.timer) clearTimeout(state.timer)
        state.timer = null
        state.previous = null
        state.pendingToggle = false
        state.burst = false
      }
      const keepBurst = () => {
        if (state.timer) clearTimeout(state.timer)
        state.burst = true
        state.pendingToggle = false
        state.timer = setTimeout(resetTap, SEEK_BURST_MS)
      }
      if (
        state.burst &&
        state.previous?.side === side &&
        now - state.previous.time <= SEEK_BURST_MS
      ) {
        state.previous = { time: now, side }
        keepBurst()
        seekByRef.current(side === 'left' ? -step : step)
        return
      }
      if (
        state.previous &&
        state.previous.side === side &&
        now - state.previous.time <= DOUBLE_TAP_MS
      ) {
        state.previous = { time: now, side }
        keepBurst()
        seekByRef.current(side === 'left' ? -step : step)
        return
      }
      const flush = state.pendingToggle
      resetTap()
      if (flush) toggleControls()
      state.previous = { time: now, side }
      if (!controlsVisibleRef.current) {
        revealControls()
      } else {
        state.pendingToggle = true
      }
      state.timer = setTimeout(() => {
        const shouldToggle = state.pendingToggle
        resetTap()
        if (shouldToggle) toggleControls()
      }, DOUBLE_TAP_MS)
    },
    [locked, drawer, picker, audioPanel, toggleControls, revealControls],
  )

  const tapHandlerRef = useRef(handleVideoTap)
  tapHandlerRef.current = handleVideoTap

  const makeSideGestures = useCallback((side: 'left' | 'right') => {
    const tap = new TapGestureRecognizer()
    tap.numberOfTapsRequired = 1
    tap.onTap = () => {
      tapHandlerRef.current(side)
    }

    const longPress = new LongPressGestureRecognizer()
    longPress.minimumPressDuration = 0.25
    longPress.allowableMovement = 14
    longPress.onLongPress = ({ state }) => {
      if (state === GestureRecognizerState.Began) {
        if (!endedRef.current) {
          triggerHaptic('longPress')
          setBoosting(true)
        }
        return
      }
      if (
        state === GestureRecognizerState.Ended ||
        state === GestureRecognizerState.Cancelled ||
        state === GestureRecognizerState.Failed
      ) {
        setBoosting(false)
      }
    }

    return [tap, longPress]
  }, [])

  drawerDismissRef.current = () => {
    setDrawer(null)
    revealControls()
  }

  const drawerGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    const springDrawerBack = () => {
      const panel = drawerPanel.current
      const scrim = drawerScrim.current
      drawerPanelAnim.current?.stopAnimation(true)
      drawerPanelAnim.current = null
      drawerScrimAnim.current?.stopAnimation(true)
      drawerScrimAnim.current = null
      if (!motionAllowedRef.current) {
        panel?.setTranslation(0, 0, 0)
        if (scrim) scrim.opacity = 1
        return
      }
      if (panel) {
        const nextPanel = panel.animateSpring(0.26, 0.84, () => {
          panel.setTranslation(0, 0, 0)
        })
        drawerPanelAnim.current = nextPanel
        nextPanel.startAnimation()
      }
      if (scrim) {
        const nextScrim = scrim.animate(0.22, AnimationCurve.EaseOut, () => {
          scrim.opacity = 1
        })
        drawerScrimAnim.current = nextScrim
        nextScrim.startAnimation()
      }
    }
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      if (!drawerOpenRef.current) return false
      const { x, y } = recognizer.translation(view)
      const vx = recognizer.velocity(view).x
      const dx = x !== 0 ? x : vx
      return dx > 0 && Math.abs(x !== 0 ? x : vx) > Math.abs(y) * 1.15
    }
    pan.onPan = (recognizer, view) => {
      const state = recognizer.state
      const panel = drawerPanel.current
      const scrim = drawerScrim.current
      if (!panel) return
      const width = Math.max(1, drawerWidthRef.current)
      if (state === GestureRecognizerState.Began) {
        drawerPanelAnim.current?.stopAnimation(true)
        drawerPanelAnim.current = null
        drawerScrimAnim.current?.stopAnimation(true)
        drawerScrimAnim.current = null
        return
      }
      if (state === GestureRecognizerState.Changed) {
        const offset = Math.max(0, recognizer.translation(view).x)
        panel.setTranslation(offset, 0, 0)
        if (scrim) scrim.opacity = Math.max(0, 1 - offset / width)
        return
      }
      if (state !== GestureRecognizerState.Ended) {
        springDrawerBack()
        return
      }
      const { x } = recognizer.translation(view)
      const velocity = recognizer.velocity(view)
      const flickedBack = velocity.x < -200
      if (!flickedBack && (x > Math.min(110, width * 0.28) || velocity.x > 650)) {
        drawerDismissRef.current()
      } else {
        springDrawerBack()
      }
    }
    return [pan]
  }, [])

  useEffect(
    () => () => {
      for (const gesture of drawerGestures) gesture.dispose()
    },
    [drawerGestures],
  )

  const leftGestures = useMemo(() => makeSideGestures('left'), [makeSideGestures])
  const rightGestures = useMemo(() => makeSideGestures('right'), [makeSideGestures])

  useEffect(
    () => () => {
      for (const gesture of leftGestures) gesture.dispose()
      for (const gesture of rightGestures) gesture.dispose()
      if (tapStateRef.current.timer) clearTimeout(tapStateRef.current.timer)
    },
    [leftGestures, rightGestures],
  )

  const drawerEpisodes = useMemo(
    () => (title ? episodesFor(title, drawerSeason) : []),
    [title, drawerSeason],
  )
  const drawerItems = useMemo<ListItem<DrawerCellTypes>[]>(() => {
    if (!title || mountedDrawer !== 'episodes') return []
    const rows: ListItem<DrawerCellTypes>[] = []
    const seen = new Set<string>()
    for (const entry of drawerEpisodes) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      rows.push({
        key: entry.id,
        type: 'episode',
        data: {
          id: entry.id,
          name: entry.name,
          season: entry.season,
          episode: entry.episode,
          runtime: entry.runtime,
          obscured:
            protect &&
            !watched.includes(entry.id) &&
            !isEpisodeWatched(title.id, entry.season, entry.episode),
          stillPath: entry.stillPath,
          active: entry.season === season && entry.episode === episode,
          isWatched: watched.includes(entry.id),
          onPlay: () => drawerActionsRef.current.startEpisode(entry.season, entry.episode),
          onToggleWatched: () => drawerActionsRef.current.toggleWatched(entry.id),
        },
      })
    }
    if (!drawerEpisodes.length) {
      rows.push({
        key: 'empty',
        type: 'empty',
        data: { message: 'Episodes are still loading.' },
      })
    }
    return rows
  }, [title, mountedDrawer, drawerEpisodes, season, episode, watched, protect, isEpisodeWatched])

  useEffect(() => {
    drawerSource.replaceData(drawerItems)
  }, [drawerItems, drawerSource])

  usePlayerPointer(playerLayout.frame, () => {
    if (!locked && !drawer && !picker) revealControls()
  })
  const togglePlayback = () => {
    touchControls()
    if (ended) seek(0)
    setPlaying((value) => !value)
  }
  const toggleMute = () => {
    mutedRef.current = !mutedRef.current
    setIsMuted(mutedRef.current)
    video.setMuted(mutedRef.current)
    showStatusNotice(mutedRef.current ? 'Muted' : 'Sound on')
    touchControls()
  }
  const changeVolume = (percent: number) => {
    touchControls()
    setVolumeState(percent)
    writeJson(volumeKey, percent)
    if (mutedRef.current && percent > 0) {
      mutedRef.current = false
      setIsMuted(false)
      video.setMuted(false)
    }
  }
  useEffect(() => {
    if (desktop) video.setVolume(volume)
  }, [video, volume])
  useDesktopMenu(
    title && playerLayout.ready && !locked && !drawer && !picker && !audioPanel
      ? {
          toggle: togglePlayback,
          mute: toggleMute,
          seek: (direction) => seekWithFeedback(direction * (preferences.seekSeconds || 10)),
        }
      : null,
  )

  const seekLatest = useRef(seekWithFeedback)
  seekLatest.current = seekWithFeedback
  const remoteSeek = useRef<{ delta: number; timer?: ReturnType<typeof setTimeout> }>({ delta: 0 })
  useEffect(() => () => clearTimeout(remoteSeek.current.timer), [])
  // A held button repeats, and each seek restarts a live conversion. Seek once, where the viewer stops.
  const queueRemoteSeek = (direction: number) => {
    const queued = remoteSeek.current
    queued.delta += direction * (preferences.seekSeconds || 10)
    setSeekNotice(queued.delta)
    clearTimeout(queued.timer)
    queued.timer = setTimeout(() => {
      const { delta } = queued
      queued.delta = 0
      if (delta) seekLatest.current(delta)
      else setSeekNotice(null)
    }, 350)
  }
  // Up moves from the play button to the buttons above it, where left and right choose a button instead of seeking.
  const remoteInButtons = useRef(false)
  useRemoteKeys((key) => {
    touchControls()
    if (key === 'back') {
      if (drawer) setDrawer(null)
      else if (controlsVisible && mediaReady && !ended && !sourceError) setControlsVisible(false)
      else close()
      return true
    }
    if (!title || !mediaReady || ended || sourceError || drawer || picker) return false
    if (key === 'toggle' || (key === 'play' && !playing) || (key === 'pause' && playing)) {
      togglePlayback()
      revealControls()
      return true
    }
    if (key === 'rewind' || key === 'forward') {
      queueRemoteSeek(key === 'forward' ? 1 : -1)
      return true
    }
    if (!controlsVisible) remoteInButtons.current = false
    if ((key === 'left' || key === 'right') && !remoteInButtons.current) {
      queueRemoteSeek(key === 'right' ? 1 : -1)
      return true
    }
    if (controlsVisible) {
      if (key === 'up') remoteInButtons.current = true
      else if (key === 'down') remoteInButtons.current = false
      return false
    }
    // The skip and restart prompts stay on screen without the controls.
    if (key === 'select' && (activeSkip || autoSkipCountdown || restartPrompt)) return false
    if (key === 'select') togglePlayback()
    revealControls()
    return true
  })

  const retrySource = () => {
    startAt.current = positionRef.current
    setSourceAttempt((attempt) => attempt + 1)
  }

  if (!title) {
    return (
      <View
        ref={playerLayout.frame}
        layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}
        style={{ background: '#000000' }}
      >
        <Text weight="bold" fontSize={18} color="#FFFFFF">
          Playback unavailable
        </Text>
        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <PrimaryButton label="Retry" full={false} onPress={retrySource} />
          <SecondaryButton label="Back" full={false} onPress={close} />
        </View>
      </View>
    )
  }

  const chromeTitle = formatChromeTitle(
    title.name,
    title.kind,
    season,
    episode,
    protect && !isEpisodeWatched(title.id, season, episode)
      ? ''
      : episodeName(title, season, episode),
  )

  const startEpisode = (nextSeason: number, nextNumber: number) => {
    if (nextSeason === season && nextNumber === episode) {
      setDrawer(null)
      return
    }
    saveProgress()
    startAt.current = undefined
    video.pause()
    const nextEp = episodesFor(title, nextSeason).find((item) => item.episode === nextNumber)
    const nextDuration = Math.max(nextEp?.runtime ?? 0, title.runtime, 0) * 60
    setSeason(nextSeason)
    setEpisode(nextNumber)
    positionRef.current = 0
    durationRef.current = nextDuration
    timelineRef.current?.syncPosition(0, nextDuration)
    setDuration(nextDuration)
    setEnded(false)
    setRestartPrompt(false)
    setAutoNextCancelled(false)
    setPlaying(true)
    setDrawer(null)
    revealControls()
  }

  const advance = () => {
    if (!nextEpisode) return
    startEpisode(nextEpisode.season, nextEpisode.episode)
  }
  advanceRef.current = nextEpisode ? advance : null
  drawerActionsRef.current = {
    selectSeason: setDrawerSeason,
    startEpisode,
    toggleWatched: (id: string) =>
      setWatched((current) =>
        current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
      ),
  }

  const cycleFitMode = () => {
    touchControls()
    triggerHaptic('light')
    const next = fitModes[(fitModes.indexOf(fitMode) + 1) % fitModes.length]!
    setFitMode(next)
    showFitToast(fitLabels[next])
  }

  const toggleFullscreen = () => {
    touchControls()
    video.setFullscreen(!fullscreenRef.current)
  }

  const lockScreen = () => {
    triggerHaptic('medium')
    setDrawer(null)
    setPicker(null)
    setAudioPanel(false)
    setControlsVisible(false)
    setUnlockHint(false)
    if (ended) seek(0)
    setPlaying(true)
    setBoosting(false)
    setFitToast(null)
    setLocked(true)
  }

  const showUnlockHint = () => {
    if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current)
    setUnlockHint(true)
    unlockTimerRef.current = setTimeout(() => setUnlockHint(false), 2600)
  }

  const unlockScreen = () => {
    triggerHaptic('light')
    if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current)
    setLocked(false)
    setUnlockHint(false)
    revealControls()
  }

  const showChrome =
    !editingPosition &&
    !locked &&
    (controlsVisible || Boolean(drawer) || Boolean(picker) || audioPanel || ended)

  const closePicker = () => {
    setPicker(null)
    revealControls()
  }

  const openMenu = (page: PlayerMenuPage) => {
    touchControls()
    setTracks(playerTracks(video.getTracks()))
    setPicker(page)
  }

  const selectPlayerTrack = (kind: 'audio' | 'text' | 'secondary', index: number) => {
    const key = seasonKeyRef.current
    if (key) {
      const saved = rememberTrack(playerTracks(video.getTracks())[kind], index)
      if (saved) {
        seasonTracksRef.current = {
          ...seasonTracksRef.current,
          [key]: { ...seasonTracksRef.current?.[key], [kind]: saved },
        }
        writeJson(seasonTracksKey, seasonTracksRef.current)
      }
    }
    handledTracks.current.add(kind)
    video.selectTrack(kind, index)
    setTracks(playerTracks(video.getTracks()))
    if (kind !== 'audio') return
    setAudioPanel(false)
    revealControls()
  }
  const toggleSubtitles = () => {
    touchControls()
    const { text } = playerTracks(video.getTracks())
    const current = text.findIndex((track) => track.selected)
    if (current >= 0) {
      lastSubtitle.current = rememberTrack(text, current)
      selectPlayerTrack('text', -1)
    } else if (text.length) {
      const last = lastSubtitle.current && matchSavedTrack(text, lastSubtitle.current)
      selectPlayerTrack('text', last ?? preferredTrack(text, preferences.subtitleLanguage) ?? 0)
    } else {
      showStatusNotice('No subtitles available')
    }
  }
  const desktopTopTitle = title.name || chromeTitle
  const desktopEpisodeRaw =
    title.kind === 'series' && (!protect || isEpisodeWatched(title.id, season, episode))
      ? episodeName(title, season, episode)
      : ''
  const desktopEpisodeClean = desktopEpisodeRaw
    .replace(/^(?:S\d+[\s._-]*E\d+|Season\s*\d+\s*Episode\s*\d+|Episode\s*\d+)\s*[:·._-]?\s*/i, '')
    .trim()
  const desktopTopSubtitle =
    title.kind === 'series'
      ? `S${season}:E${episode}${desktopEpisodeClean ? ` "${desktopEpisodeClean}"` : ''}`
      : title.year
        ? String(title.year)
        : ''
  const subtitleChoices = (kind: 'text' | 'secondary') => {
    const list = tracks[kind] ?? []
    return [
      {
        label: 'Off',
        selected: !list.some((track) => track.selected),
        onPress: () => selectPlayerTrack(kind, -1),
      },
      ...list.map((track, index) => ({
        ...track,
        onPress: () => selectPlayerTrack(kind, index),
      })),
    ]
  }
  const switchStream = (next: StreamChoice) => {
    if (stream)
      setStream({
        ...next,
        headers: stream.headers,
        startAt: sharedStart(next.kind, positionRef.current),
      })
  }
  const compatible =
    stream?.kind === 'prepared' || (stream?.kind === 'live' && !stream.quality)
  const qualityChoices =
    serverPlayback && stream
      ? [
          {
            label: 'Original',
            selected: stream.kind === 'original',
            onPress: () => {
              if (stream.kind !== 'original')
                switchStream({ kind: 'original', url: serverPlayback.url })
            },
          },
          {
            label: 'Compatible',
            selected: compatible,
            onPress: () => {
              if (compatible) return
              switchStream(
                serverPlayback.preparedUrl
                  ? { kind: 'prepared', url: serverPlayback.preparedUrl }
                  : { kind: 'live', url: serverPlayback.conversionUrl },
              )
            },
          },
          ...serverPlayback.qualities.map(({ id, label }) => {
            const selected = stream.kind === 'live' && stream.quality === id
            return {
              label,
              selected,
              onPress: () => {
                if (!selected)
                  switchStream({ kind: 'live', url: serverPlayback.conversionUrl, quality: id })
              },
            }
          }),
        ]
      : []
  const addSubtitle = async (source: string, language: string) => {
    handledTracks.current.add('text')
    await video.addSubtitle(source, language)
    setTracks(playerTracks(video.getTracks()))
  }
  const addSubtitleFile = async () => {
    const { paths } = await DesktopDialog.showOpenDialog({
      canChooseFiles: true,
      filters: [{ name: 'Subtitles', extensions: ['srt', 'ass', 'ssa', 'vtt'] }],
    })
    const path = paths[0]
    if (!path) return
    await addSubtitle(encodeURI(`file://${path}`).replace(/[#?]/g, encodeURIComponent), '').catch(
      () => showStatusNotice('This subtitle file could not be opened.'),
    )
  }
  const showDirectPreview = (seconds: number) => {
    const source = activeStream.current
    if (!source || source.kind === 'live' || unseekable.current) return
    // A desktop preview has its own decoder; elsewhere this seeks the video itself.
    if (!desktop && Date.now() - lastPreview.current < 90) return
    lastPreview.current = Date.now()
    video.previewSeek(seconds)
  }
  const hasActiveSubtitle = Boolean(tracks.text?.some((track) => track.selected))

  const openingVideo = !mediaReady
  const bottomBase = Math.max(insets.bottom, 8)
  // Desktop controls share the title-bar row with the window buttons, which full screen hides.
  const topBase = desktop ? 3 : Math.max(insets.top, 10)
  const leftBase = Math.max(insets.left, 10) + (desktop && insets.top > 0 ? 76 : 0)
  const skipVisible = Boolean(
    mediaReady &&
      !audioPanel &&
      (autoSkipCountdown || activeSkip) &&
      preferences.skipMarkers !== 'off' &&
      !locked &&
      !drawer &&
      !scrubbing &&
      !ended,
  )

  return (
    <View ref={playerLayout.frame} layout={{ flex: 1 }} style={{ background: '#000000' }}>
      <FluxVideoHost video={video} layout={fill} />

      {inPictureInPicture ? null : !playerLayout.ready ? (
        <View layout={fill} style={{ background: '#000000' }} />
      ) : sourceError ? (
        <View
          layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 }}
          style={{ background: '#000000' }}
        >
          <Text weight="bold" fontSize={17} color="#FFFFFF" textAlign="center">
            Playback unavailable
          </Text>
          <Text weight="regular" fontSize={13} color="rgba(255,255,255,0.7)" textAlign="center">
            {sourceError}
          </Text>
          <View layout={{ flexDirection: 'row', gap: 12 }}>
            <PrimaryButton label="Retry" full={false} onPress={retrySource} />
            <SecondaryButton label="Back" full={false} onPress={close} />
          </View>
        </View>
      ) : (
        <>
          {!locked && !audioPanel && !tv ? (
            <View layout={{ ...fill, flexDirection: 'row' }}>
              <View layout={{ flex: 1 }} gestureRecognizers={leftGestures} />
              <View layout={{ flex: 1 }} gestureRecognizers={rightGestures} />
            </View>
          ) : null}

          {openingVideo ? (
            <View
              isUserInteractionEnabled={false}
              layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 24 }}
            >
              <View
                layout={{
                  width: 64,
                  height: 64,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                style={{ background: colors.surface, cornerRadius: 20 }}
              >
                <FluxSpinner size={30} />
              </View>
            </View>
          ) : null}

          {!locked ? <SeekSideOverlay seconds={seekNotice} /> : null}
          {boosting && !locked ? <BoostBadge /> : null}
          <FitToast label={fitToast} />

          {showChrome ? (
            <View
              layout={fill}
              // The remote stays inside whatever is open over the controls.
              isUserInteractionEnabled={!tv || !(picker || drawer || ended)}
            >
              {desktop && <View isUserInteractionEnabled={false}
                layout={{position:'absolute',top:0,left:0,right:0,height:152}}
                style={{background:gradient([rgba('#000000',0.78),rgba('#000000',0)])}}/>}
              {!openingVideo && !ended ? (
                <View
                  layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: desktop ? 230 : 170 }}
                  style={{
                    background: gradient(
                      [rgba('#000000', 0), rgba('#000000', 0.88)],
                      { x: 0, y: 0 },
                      { x: 0, y: 1 },
                    ),
                  }}
                />
              ) : null}

              {!openingVideo && !ended && viewportWidth >= 600 ? (
                <View
                  layout={{
                    position: 'absolute',
                    top: topBase + (desktop ? 7 : 16),
                    left: leftBase + (tv ? 14 : desktop ? 62 : 70),
                    right: desktop
                      ? 300
                      : Math.max(insets.right, 10) + (serverPlayback ? 234 : 132),
                    alignItems: desktop ? 'flex-start' : 'center',
                    minHeight: desktop ? 40 : undefined,
                    justifyContent: 'center',
                    gap: desktop ? 2 : 0,
                  }}
                >
                  <Text
                    weight="bold"
                    fontSize={desktop ? 17 : 15}
                    lineHeight={desktop ? 21 : undefined}
                    color="rgba(255,255,255,0.96)"
                    textAlign={desktop ? 'start' : 'center'}
                    numberOfLines={1}
                    layout={{ maxWidth: '100%' }}
                  >
                    {desktop ? desktopTopTitle : chromeTitle}
                  </Text>
                  {desktop && desktopTopSubtitle ? (
                    <Text
                      weight="medium"
                      fontSize={12}
                      lineHeight={16}
                      color="rgba(255,255,255,0.72)"
                      numberOfLines={1}
                      layout={{ maxWidth: '100%' }}
                    >
                      {desktopTopSubtitle}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <View
                layout={{
                  position: 'absolute',
                  left: leftBase + 12,
                  top: topBase + 8,
                }}
              >
                {tv ? null : desktop ? (
                  <CircleButton
                    icon={closeIcon}
                    size={38}
                    iconSize={18}
                    background={overlayButton}
                    color="#FFFFFF"
                    onPress={close}
                  />
                ) : (
                  <BackButton onPress={close} />
                )}
              </View>

              {/* First in the tree, so a remote lands on Play. */}
              {!openingVideo && !ended ? (
                <View
                  layout={{
                    position: 'absolute',
                    top: desktop ? undefined : '50%',
                    bottom: desktop ? bottomBase + 12 : undefined,
                    left: 0,
                    right: 0,
                    marginTop: desktop ? 0 : -38,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: desktop ? 24 : 28,
                  }}
                >
                  <Pressable
                    onPress={() => seekWithFeedback(-(preferences.seekSeconds || 10))}
                    disabled={tv}
                    layout={{
                      width: 54,
                      height: 54,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{
                      background: desktop ? 'transparent' : colors.surface,
                      cornerRadius: 999,
                    }}
                  >
                    <Icon source={seekBackIcon} size={40} color={colors.ink} />
                    <Text
                      weight="bold"
                      fontSize={12}
                      color={colors.ink}
                      layout={{ position: 'absolute', top: 22 }}
                    >
                      {String(preferences.seekSeconds || 10)}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={togglePlayback}
                    haptic="light"
                    pressScale={0.94}
                    layout={{
                      width: desktop ? 52 : 76,
                      height: desktop ? 52 : 76,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{ background: colors.brand, cornerRadius: 999 }}
                  >
                    <Icon
                      source={playing ? pauseIcon : playIcon}
                      size={desktop ? 24 : 38}
                      color={colors.onBrand}
                    />
                  </Pressable>
                  <Pressable
                    onPress={() => seekWithFeedback(preferences.seekSeconds || 10)}
                    disabled={tv}
                    layout={{
                      width: 54,
                      height: 54,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{
                      background: desktop ? 'transparent' : colors.surface,
                      cornerRadius: 999,
                    }}
                  >
                    <Icon source={seekForwardIcon} size={40} color={colors.ink} />
                    <Text
                      weight="bold"
                      fontSize={12}
                      color={colors.ink}
                      layout={{ position: 'absolute', top: 22 }}
                    >
                      {String(preferences.seekSeconds || 10)}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              <View
                layout={{
                  position: 'absolute',
                  right: Math.max(insets.right, 10) + 14,
                  top: topBase + 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                {desktop ? (
                  <>
                    <CircleButton
                      icon={subtitlesIcon}
                      size={38}
                      iconSize={19}
                      background={hasActiveSubtitle ? '#FFFFFF' : overlayButton}
                      color={hasActiveSubtitle ? '#101012' : '#FFFFFF'}
                      onPress={toggleSubtitles}
                    />
                    {tv ? null : (
                      <VolumeButton
                        size={38}
                        level={volume}
                        muted={isMuted}
                        background={overlayButton}
                        onHover={volumeHover.hoverButton}
                        onMute={toggleMute}
                      />
                    )}
                    {title.kind === 'series' ? (
                      <CircleButton
                        icon={listVideo}
                        size={38}
                        iconSize={19}
                        background={drawer === 'episodes' ? '#FFFFFF' : overlayButton}
                        color={drawer === 'episodes' ? '#101012' : '#FFFFFF'}
                        onPress={() => {
                          touchControls()
                          setPicker(null)
                          setSeasonMenu(null)
                          setDrawerSeason(season)
                          setDrawer('episodes')
                        }}
                      />
                    ) : null}
                    {tv ? null : (
                      <CircleButton
                        icon={fullscreenIcon}
                        size={38}
                        iconSize={18}
                        background={overlayButton}
                        color="#FFFFFF"
                        onPress={toggleFullscreen}
                      />
                    )}
                    <CircleButton
                      icon={moreIcon}
                      size={38}
                      iconSize={19}
                      background={picker ? '#FFFFFF' : overlayButton}
                      color={picker ? '#101012' : '#FFFFFF'}
                      onPress={() => openMenu('settings')}
                    />
                  </>
                ) : (
                  <>
                    <CircleButton
                      icon={fullscreenIcon}
                      onPress={cycleFitMode}
                      size={48}
                      iconSize={21}
                      background={colors.tonal}
                      color={colors.ink}
                    />
                    <CircleButton
                      icon={clockIcon}
                      size={48}
                      iconSize={22}
                      background={sleepChoice !== 'off' ? colors.brand : colors.tonal}
                      color={sleepChoice !== 'off' ? colors.onBrand : colors.ink}
                      onPress={() => setPicker('sleep')}
                    />
                    {serverPlayback && stream ? (
                      <Chip label="Quality" outlined={false} onPress={() => setPicker('quality')} />
                    ) : null}
                  </>
                )}
              </View>

              {!openingVideo && !ended ? (
                <PlayerTimeline
                  ref={timelineRef}
                  leftInset={leftInset}
                  rightInset={rightInset}
                  positionRef={positionRef}
                  duration={duration}
                  initialPosition={initial}
                  bottom={bottomBase + (desktop ? 79 : 52)}
                  onSeek={(seconds) => {
                    touchControls()
                    seek(seconds)
                  }}
                  onHover={(state) => {
                    scrubPreviewRef.current?.update(state)
                    if (state) showDirectPreview(state.time)
                    else video.previewSeek(-1)
                  }}
                  onScrubState={(nextScrub) => {
                    scrubPreviewRef.current?.update(nextScrub)
                    const active = nextScrub !== null
                    const direct =
                      !unseekable.current &&
                      activeStream.current &&
                      activeStream.current.kind !== 'live'
                    if (
                      nextScrub &&
                      !nextScrub.cancelling &&
                      direct &&
                      scrubbingRef.current
                    ) {
                      showDirectPreview(nextScrub.time)
                    }
                    if (scrubbingRef.current === active) return
                    if (direct) {
                      if (active) {
                        lastPreview.current = 0
                        video.pause()
                      } else if (playingRef.current) video.play()
                    }
                    scrubbingRef.current = active
                    touchControls()
                    setScrubbing(active)
                  }}
                  onTouch={touchControls}
                />
              ) : null}

              {/* A file on this Mac gets a native card with the frame and its time. */}
              {!openingVideo && !ended && !(desktop && /^(?:file:|\/)/.test(stream?.url ?? '')) ? (
                <ScrubPreview
                  ref={scrubPreviewRef}
                  leftInset={leftInset}
                  viewportWidth={safeWidth}
                  trickplay={desktop ? serverPlayback?.trickplay : undefined}
                  bottom={bottomBase + (desktop ? 127 : 100)}
                />
              ) : null}

              {desktop && !tv && nextEpisode && !openingVideo && !ended ? (
                <View
                  layout={{
                    position: 'absolute',
                    right: Math.max(insets.right, 10) + 14,
                    bottom: bottomBase + 17,
                  }}
                >
                  <ToolButton
                    icon={skipForwardIcon}
                    label="Next episode"
                    background={overlayButton}
                    onPress={advance}
                  />
                </View>
              ) : null}

              {!desktop && !openingVideo && !ended ? (
                <View
                  layout={{
                    position: 'absolute',
                    left: leftInset + 16,
                    right: rightInset + 16,
                    bottom: bottomBase + 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                  }}
                >
                  <ToolButton
                    icon={speedIcon}
                    label={`Speed (${speed}×)`}
                    onPress={() => {
                      touchControls()
                      setPicker('speed')
                    }}
                  />
                  <ToolButton icon={lockIcon} label="Lock" onPress={lockScreen} />
                  {title.kind === 'series' ? (
                    <ToolButton
                      icon={listVideo}
                      label="Episodes"
                      onPress={() => {
                        touchControls()
                        setSeasonMenu(null)
                        setDrawerSeason(season)
                        setDrawer('episodes')
                      }}
                    />
                  ) : null}
                  <ToolButton
                    icon={subtitlesIcon}
                    label="Audio & Subtitles"
                    onPress={() => {
                      touchControls()
                      setAudioPanel(true)
                    }}
                  />
                  {nextEpisode ? (
                    <ToolButton icon={skipForwardIcon} label="Next episode" onPress={advance} />
                  ) : null}
                </View>
              ) : null}

              {noticeMessage ? (
                <View
                  layout={{
                    position: 'absolute',
                    left: 64,
                    right: 64,
                    bottom: bottomBase + 116,
                    alignItems: 'center',
                  }}
                >
                  <Text weight="medium" fontSize={13} color={colors.muted} textAlign="center">
                    {noticeMessage}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {ended && !sourceError ? (
            <PlaybackEndActions
              insets={insets}
              hasNextEpisode={Boolean(nextEpisode)}
              autoNextArmed={Boolean(
                preferences.autoNext && !autoNextCancelled && nextEpisode && sleepChoice !== 'end',
              )}
              countdown={countdown}
              onReplay={() => {
                seek(0)
                setPlaying(true)
                revealControls()
              }}
              onCancelAutoNext={() => setAutoNextCancelled(true)}
              onNext={advance}
            />
          ) : null}

          {locked ? (
            <LockedOverlay
              unlockHint={unlockHint}
              onShowHint={showUnlockHint}
              onUnlock={unlockScreen}
              insets={insets}
            />
          ) : null}

          {restartPrompt &&
          mediaReady &&
          !editingPosition &&
          !audioPanel &&
          !locked &&
          !drawer &&
          !picker &&
          !scrubbing &&
          !ended &&
          !sourceError ? (
            <PlayFromStartPrompt
              right={Math.max(insets.right, 16) + 12}
              bottom={
                skipVisible
                  ? bottomBase + 116 + 58
                  : showChrome
                    ? bottomBase + 116
                    : bottomBase + 16
              }
              onRestart={() => {
                seek(0)
                setRestartPrompt(false)
                setPlaying(true)
                revealControls()
              }}
              onClose={() => setRestartPrompt(false)}
            />
          ) : null}

          {!desktop && picker === 'sleep' && !locked ? (
            <PlayerOptionsPanel title="Sleep timer" onClose={closePicker}>
              {SLEEP_CHOICES.map(([choice, label]) => (
                <PlayerOption
                  key={String(choice)}
                  label={label}
                  selected={sleepChoice === choice}
                  onPress={() => {
                    closePicker()
                    setSleepChoice(choice)
                    showFitToast(choice === 'off' ? 'Sleep timer off' : `Sleep timer: ${label}`)
                  }}
                />
              ))}
            </PlayerOptionsPanel>
          ) : null}

          {!desktop && picker === 'quality' && !locked ? (
            <PlayerOptionsPanel title="Quality" onClose={closePicker}>
              {qualityChoices.map((choice) => (
                <PlayerOption
                  key={choice.label}
                  {...choice}
                  onPress={() => {
                    closePicker()
                    choice.onPress()
                  }}
                />
              ))}
            </PlayerOptionsPanel>
          ) : null}

          <SpeedPanel
            visible={!desktop && picker === 'speed' && !locked}
            rate={speed}
            onClose={() => {
              setPicker(null)
              revealControls()
            }}
            onSelect={(rate) => {
              setSpeed(rate)
              setPicker(null)
              revealControls()
              showFitToast(`${rate}× speed`)
            }}
          />

          {desktop && showChrome && volumeHover.open && !picker && !drawer ? (
            <VolumeSlider
              shown={isMuted ? 0 : volume}
              top={topBase + 8 + 38}
              // The buttons to its right are as wide, with the same gap.
              right={Math.max(insets.right, 10) + 14 + 46 * (title.kind === 'series' ? 3 : 2)}
              width={38}
              onLevel={changeVolume}
              onHover={volumeHover.hoverSlider}
              onDrag={volumeHover.drag}
            />
          ) : null}
          {desktop && picker && !locked ? (
            <PlayerMenu
              page={picker}
              top={topBase + 56}
              right={Math.max(insets.right, 10) + 14}
              maxHeight={Math.max(240, viewportHeight - topBase - 56 - bottomBase - 130)}
              onPage={setPicker}
              onClose={closePicker}
              audio={(tracks.audio ?? []).map((track, index) => ({
                ...track,
                onPress: () => selectPlayerTrack('audio', index),
              }))}
              subtitles={subtitleChoices('text')}
              second={subtitleChoices('secondary')}
              speed={speed}
              onSpeed={setSpeed}
              fit={fitModes.map((mode) => ({
                label: fitLabels[mode],
                selected: mode === fitMode,
                onPress: () => setFitMode(mode),
              }))}
              sleep={SLEEP_CHOICES.map(([choice, label]) => ({
                label,
                selected: choice === sleepChoice,
                onPress: () => setSleepChoice(choice),
              }))}
              quality={qualityChoices}
              delay={subtitleDelay}
              onDelay={updateSubtitleDelay}
              size={subtitleSize}
              onSize={(size) => {
                setSubtitleSize(size)
                writeJson(subtitleSizeKey, size)
              }}
              preset={subtitleStyle}
              onPreset={(preset) => {
                setSubtitleStyle(preset)
                writeJson(subtitleStyleKey, preset)
              }}
              position={subtitlePosition}
              onPosition={(position) => {
                setSubtitlePosition(position)
                writeJson(subtitleKey, position)
              }}
              secondPosition={secondaryPosition}
              onSecondPosition={(position) => {
                setSecondaryPosition(position)
                writeJson(secondaryPositionKey, position)
              }}
              search={!tv && online && title.tmdbId ? { title, season, episode } : undefined}
              searchLanguage={preferences.subtitleLanguage}
              onAddFile={() => void addSubtitleFile()}
              onDownload={addSubtitle}
            />
          ) : null}

          <AudioPanel
            visible={audioPanel && !locked}
            audioTracks={tracks.audio ?? []}
            subtitleTracks={tracks.text ?? []}
            secondaryTracks={Platform.OS === 'android' ? tracks.secondary : undefined}
            editingSecondary={editingSecondary}
            subtitlePosition={
              Platform.OS === 'android'
                ? editingSecondary
                  ? secondaryPosition
                  : subtitlePosition
                : undefined
            }
            subtitleDelay={subtitleDelay}
            subtitleStyle={editingSecondary ? secondaryStyle : subtitleStyle}
            subtitleSize={editingSecondary ? secondarySize : subtitleSize}
            editingPosition={editingPosition}
            onEditPosition={(editing, secondary = false) => {
              setEditingSecondary(secondary)
              setEditingPosition(editing)
            }}
            onPositionChange={(value) => {
              if (editingSecondary) setSecondaryPosition(value)
              else setSubtitlePosition(value)
              writeJson(editingSecondary ? secondaryPositionKey : subtitleKey, value)
            }}
            onDelayChange={
              Platform.OS === 'android' && typeof video.setSubtitleDelay === 'function'
                ? updateSubtitleDelay
                : undefined
            }
            onStyleChange={(preset) => {
              if (editingSecondary) setSecondaryStyle(preset)
              else setSubtitleStyle(preset)
              writeJson(editingSecondary ? 'player.secondaryStyle' : subtitleStyleKey, preset)
            }}
            onSizeChange={(size) => {
              if (editingSecondary) setSecondarySize(size)
              else setSubtitleSize(size)
              writeJson(editingSecondary ? 'player.secondarySizePercent' : subtitleSizeKey, size)
            }}
            onClose={() => {
              setAudioPanel(false)
              revealControls()
            }}
            onSelectAudio={(index) => selectPlayerTrack('audio', index)}
            onSelectSubtitle={(index, secondary) =>
              selectPlayerTrack(secondary ? 'secondary' : 'text', index)
            }
          />

          {mountedDrawer ? (
            <View layout={fill}>
              <View
                ref={drawerScrim}
                layout={fill}
                style={{ background: 'rgba(0,0,0,0.6)', opacity: 0 }}
              >
                <Pressable
                  onPress={() => {
                    setDrawer(null)
                    revealControls()
                  }}
                  layout={fill}
                  cursor="default"
                  pressScale={1}
                />
              </View>
              <View
                ref={drawerPanel}
                gestureRecognizers={drawerGestures}
                layout={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  width: drawerWidth,
                }}
                style={{ background: colors.surfaceLow, opacity: 0 }}
              >
                <View layout={{ flex: 1, paddingTop: Math.max(insets.top, 8), paddingRight: rightInset }}>
                  <View
                    layout={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: 20,
                      paddingVertical: 12,
                    }}
                  >
                    <Text weight="bold" fontSize={17} color={colors.ink} layout={{ flex: 1 }}>
                      {`Episodes (${drawerEpisodes.length})`}
                    </Text>
                    {(title.seasons?.length ?? 0) > 1 ? (
                      <View ref={seasonTrigger} layout={{ marginRight: 8 }}>
                        <Pressable
                          onPress={() => setSeasonMenu(anchorOf(seasonTrigger.current))}
                          layout={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            minHeight: 44,
                            gap: 6,
                            paddingHorizontal: 12,
                          }}
                          style={{ background: colors.elevated, cornerRadius: 999 }}
                        >
                          <Text weight="medium" fontSize={13} color={colors.ink}>
                            {`Season ${drawerSeason}`}
                          </Text>
                          <Icon source={chevronDownIcon} size={14} color={colors.ink} />
                        </Pressable>
                      </View>
                    ) : null}
                    <CircleButton
                      icon={closeIcon}
                      onPress={() => {
                        setDrawer(null)
                        revealControls()
                      }}
                      size={44}
                      iconSize={18}
                      background={colors.elevated}
                      color={colors.ink}
                    />
                  </View>

                  <View layout={{ flex: 1 }}>
                    <List
                      layout={{ flex: 1 }}
                      estimatedItemSize={74}
                      dataSource={drawerSource}
                      renderers={drawerRenderers}
                      contentPadding={{ top: 8, bottom: Math.max(insets.bottom, 20) }}
                      showsVerticalScrollIndicator={false}
                    />
                  </View>
                </View>
              </View>
              {drawer && seasonMenu ? (
                <FloatingMenu
                  anchor={seasonMenu}
                  align="end"
                  width={200}
                  onClose={() => setSeasonMenu(null)}
                >
                  {title.seasons?.map((item) => (
                    <FloatingMenuItem
                      key={item.number}
                      label={`Season ${item.number}`}
                      selected={item.number === drawerSeason}
                      onPress={() => {
                        setDrawerSeason(item.number)
                        setSeasonMenu(null)
                      }}
                    />
                  ))}
                </FloatingMenu>
              ) : null}
            </View>
          ) : null}
          {mediaReady &&
          !audioPanel &&
          autoSkipCountdown &&
          preferences.skipMarkers !== 'off' &&
          !locked &&
          !drawer &&
          !scrubbing &&
          !ended ? (
            <View
              layout={{
                position: 'absolute',
                right: Math.max(insets.right, 16) + 12,
                bottom: bottomBase + 116,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <WatchSkipButton
                kind={autoSkipCountdown.kind}
                onPress={() => watchSegment(autoSkipCountdown.kind)}
              />
              <CountdownSkipButton
                kind={autoSkipCountdown.kind}
                key={JSON.stringify([markerFileId, season, episode, autoSkipCountdown.kind, autoSkipCountdown.end])}
                playing={playing}
                positionRef={positionRef}
                end={autoSkipCountdown.end}
                onPress={() => skipSegment(autoSkipCountdown.kind)}
              />
            </View>
          ) : mediaReady &&
            !audioPanel &&
            activeSkip &&
            preferences.skipMarkers !== 'off' &&
            !locked &&
            !drawer &&
            !scrubbing &&
            !ended ? (
            <View
              layout={{
                position: 'absolute',
                right: Math.max(insets.right, 16) + 12,
                bottom: bottomBase + 116,
              }}
            >
              <CircleSkipButton kind={activeSkip} onPress={() => skipSegment(activeSkip)} />
            </View>
          ) : null}
        </>
      )}
    </View>
  )
}

function WatchSkipButton({ kind, onPress }: { kind: LearnedSkipKind; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      haptic="selection"
      layout={{ minHeight: 44, paddingHorizontal: 18, justifyContent: 'center' }}
      style={{ background: tonal, cornerRadius: 999 }}
    >
      <Text weight="bold" fontSize={14} color={ink}>
        {watchSegmentLabel(kind)}
      </Text>
    </Pressable>
  )
}

function CountdownSkipButton({
  kind,
  playing,
  positionRef,
  end,
  onPress,
}: {
  kind: LearnedSkipKind
  playing: boolean
  positionRef: { current: number }
  end: number
  onPress: () => void
}) {
  const baseLabel = { intro: 'Skip intro', recap: 'Skip recap' }[kind]
  const totalMs = AUTO_SKIP_COUNTDOWN_SECONDS * 1000
  const [remainingMs, setRemainingMs] = useState(totalMs)
  const remaining = useRef(totalMs)
  const skip = useRef(onPress)
  useLayoutEffect(() => {
    skip.current = onPress
  }, [onPress])
  const finish = useCallback(() => {
    if (remaining.current <= 0) return
    remaining.current = 0
    skip.current()
  }, [])
  useLayoutEffect(() => {
    if (!playing) return
    let previous = positionRef.current
    let last = Date.now()
    const timer = setInterval(() => {
      const position = positionRef.current
      if (position === previous) return
      const now = Date.now()
      // Count only observed playback, excluding stalls and large seeks.
      const elapsed = Math.min(now - last, (position - previous) * 1000)
      previous = position
      last = now
      if (elapsed <= 0 || position >= end) return
      if (remaining.current <= elapsed) {
        clearInterval(timer)
        finish()
      } else {
        remaining.current -= elapsed
        setRemainingMs(remaining.current)
      }
    }, 50)
    return () => clearInterval(timer)
  }, [playing, end, positionRef, finish])
  const fillFraction = Math.max(0, Math.min(1, 1 - remainingMs / totalMs))
  const seconds = Math.max(1, Math.ceil(remainingMs / 1000))
  return (
    <Pressable
      onPress={finish}
      haptic="light"
      layout={{
        minHeight: 44,
        paddingHorizontal: 18,
        justifyContent: 'center',
        overflow: 'hidden',
      }}
      style={{ background: '#FCFCFC', cornerRadius: 999 }}
    >
      <View
        layout={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: `${Math.round(fillFraction * 100)}%`,
        }}
        style={{ background: 'rgba(0, 0, 0, 0.14)' }}
      />
      <Text weight="bold" fontSize={14} color="#181818">{`${baseLabel} · ${seconds}s`}</Text>
    </Pressable>
  )
}

function CircleSkipButton({ kind, onPress }: { kind: SkipMarkerKind; onPress: () => void }) {
  const label = { intro: 'Skip intro', recap: 'Skip recap', outro: 'Skip credits' }[kind]
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      layout={{ minHeight: 44, paddingHorizontal: 18, justifyContent: 'center' }}
      style={{ background: '#FCFCFC', cornerRadius: 999 }}
    >
      <Text weight="bold" fontSize={14} color="#181818">
        {label}
      </Text>
    </Pressable>
  )
}

function ToolButton({
  icon,
  label,
  onPress,
  active = false,
  background,
}: {
  icon: Parameters<typeof CircleButton>[0]['icon']
  label: string
  onPress: () => void
  active?: boolean
  background?: string
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      pressScale={0.95}
      layout={{
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 8,
      }}
      style={{
        background: active ? colors.brand : (background ?? colors.tonal),
        cornerRadius: 999,
      }}
    >
      <Icon source={icon} size={19} color={active ? colors.onBrand : colors.ink} />
      <Text
        weight="medium"
        fontSize={13.5}
        numberOfLines={1}
        color={active ? colors.onBrand : colors.ink}
      >
        {label}
      </Text>
    </Pressable>
  )
}
