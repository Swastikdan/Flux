import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import {
  getTitle,
  setScannedTitles,
  setServerTitles as setCatalogServerTitles,
  type Title,
} from '@/data/catalog'
import {
  createScannedTitles,
  matchScannedRoots,
  mergeScannedMatches,
  nativeLibrary,
  pickLibraryFolder,
  refreshLibraryFolder,
  scannedSeriesId,
  type LibraryFolderKind,
  type LibraryRoot,
  type LocalMatch,
} from '@/local-library'
import { readJson, writeJson } from '@/storage'
import {
  loadServerHome,
  loadServerTitles,
  loadServerTmdbCollections,
  type ServerTmdbCollection,
  loadServerWatchlist,
  setServerWatchlist,
  type ServerHome,
} from '@/server/catalog'
import { onlineId, parseOnlineId, loadOnlineTitle, setMetadataPreferences } from '@/online'
import { posterUrl, setPosterSize } from '@/remote-image'
import { familyAllows, type FamilyLevel } from '@/family'
import { isWatchStatus, type WatchStatus } from '@/watchlist'
import {
  PEBBLY_URL,
  loadPebblyWatchlist,
  pebblyBaseUrl,
  pushPebblyWatchlist,
  type PebblyItem,
  type PebblyPushItem,
} from '@/pebbly'
import { getServerSession } from '@/server/session'
import {
  authenticateServer,
  connectServerSession,
  disconnectServerSession,
  ServerUnauthorizedError,
  type ServerAuth,
  type ServerSession,
} from '@/server/transport'

export type WatchingMode = 'local' | 'hybrid' | 'online'
export type LibrarySource = 'all' | 'device' | 'server' | 'online'

export type Preferences = {
  mode: WatchingMode
  source: LibrarySource
  autoNext: boolean
  autoSubtitles: boolean
  backgroundPlay: boolean
  onlineAutoplay: boolean
  onlineEpisodeSelector: boolean
  seekSeconds: number
  skipMarkers: 'off' | 'button' | 'automatic'
  playbackRate: number
  audioLanguage: string
  subtitleLanguage: string
  downloadQuality: '1080p' | '720p' | '4K'
  downloadsOnWifiOnly: boolean
  movyAutoCreateAccount: boolean
  movyAccountCap: 1 | 2 | 3

  familyLevel: FamilyLevel
  familyBlockUnrated: boolean
  familyRegion: string
  familyPin: string
  metadataLanguage: string
  metadataRegion: string
  posterSize: 'w342' | 'w500' | 'w780' | 'original'
  metadataEnabled: boolean
  artworkFetching: boolean
  serverUrl: string
  connected: boolean
  onboardingCompleted: boolean
}

export type Progress = {
  position: number
  duration: number
  season?: number
  episode?: number
}

export type CustomCollection = {
  id: string
  name: string
  titleIds: string[]
}

export type HiddenSnapshot = {
  name: string
  year: number
  kind: 'movie' | 'series'
  posterPath: string
}

export type WatchMeta = {
  updatedAt: Record<string, number>
  removedAt: Record<string, number>
}

export type PebblyConnection = {
  url: string
  token: string
  lastSyncAt: number | null
}

export type PebblyPhase = 'off' | 'connecting' | 'syncing' | 'connected' | 'error'

type AppState = {
  preferences: Preferences
  progress: Record<string, Progress>
  watchlist: string[]
  watchStatuses: Record<string, WatchStatus>
  pebbly: PebblyConnection
  pebblyPhase: PebblyPhase
  pebblyError: string
  hidden: string[]
  hiddenSnapshots: Record<string, HiddenSnapshot>
  recentSearches: string[]
  customCollections: CustomCollection[]
  matches: Record<string, LocalMatch>
  libraryRoots: LibraryRoot[]
  localTitles: Title[]
  libraryTitles: Title[]
  onlineCatalogRevision: number
  localCatalogRevision: number
  serverSession: ServerSession | null
  serverHome: ServerHome | null
  serverTitles: Title[]
  serverTmdbCollections: ServerTmdbCollection[]
  serverStatus: 'disconnected' | 'loading' | 'connected' | 'error'
  serverError: string
  connectServer: (address: string, auth: ServerAuth) => Promise<void>
  disconnectServer: () => Promise<void>
  refreshServer: () => Promise<void>
  setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void
  setWatchStatus: (id: string, status: WatchStatus) => void
  removeWatchlist: (id: string) => void
  isWatchlisted: (id: string) => boolean
  watchStatusFor: (id: string) => WatchStatus | null
  connectPebbly: (url: string, token: string) => Promise<void>
  disconnectPebbly: () => void
  syncPebbly: () => Promise<void>
  setProgress: (id: string, progress: Progress) => void
  progressFor: (id: string) => Progress | undefined
  toggleHidden: (id: string) => void
  isHidden: (id: string) => boolean
  rememberSearch: (query: string) => void
  isFamilyAllowed: (title: Title) => boolean
  createCollection: (name: string, titleIds?: string[]) => string
  renameCollection: (id: string, name: string) => void
  deleteCollection: (id: string) => void
  addToCollection: (id: string, titleId: string) => void
  removeFromCollection: (id: string, titleId: string) => void
  moveCollectionTitle: (id: string, titleId: string, direction: -1 | 1) => void
  addLibraryFolder: (kind?: LibraryFolderKind, replaceUri?: string) => Promise<boolean>
  registerDownloadedFolder: (uri: string, kind: LibraryFolderKind) => Promise<void>
  refreshLibrary: (uri?: string) => Promise<{ scanned: number; videos: number; unavailable: string[]; missing: number }>
  removeLibraryFolder: (uri: string) => void
  deleteLibraryFile: (rootUri: string, fileUri: string) => Promise<void>
  setLibraryFolderKind: (uri: string, kind: LibraryFolderKind) => void
  applyLocalMatch: (id: string, match: LocalMatch) => void
  applyFolderSeriesMatch: (rootUri: string, directory: string, match: LocalMatch) => void
  clearLocalMatch: (id: string) => void
}

const defaultPreferences: Preferences = {
  mode: 'hybrid',
  source: 'all',
  autoNext: true,
  autoSubtitles: true,
  backgroundPlay: false,
  onlineAutoplay: true,
  onlineEpisodeSelector: true,
  seekSeconds: 10,
  skipMarkers: 'off',
  playbackRate: 1,
  audioLanguage: 'File default',
  subtitleLanguage: 'English',
  downloadQuality: '1080p',
  downloadsOnWifiOnly: true,
  movyAutoCreateAccount: false,
  movyAccountCap: 2,
  familyLevel: 'off',
  familyBlockUnrated: true,
  familyRegion: 'US',
  familyPin: '',
  metadataLanguage: 'en-US',
  metadataRegion: 'US',
  posterSize: 'original',
  metadataEnabled: true,
  artworkFetching: true,
  serverUrl: '',
  connected: false,
  onboardingCompleted: false,
}

const KEYS = {
  preferences: 'flux.preferences.v1',
  progress: 'flux.progress.v1',
  watchlist: 'flux.watchlist.v1',
  watchStatuses: 'flux.watchlist.status.v1',
  watchMeta: 'flux.watchlist.meta.v1',
  pebbly: 'flux.pebbly.v1',
  hidden: 'flux.hidden.v1',
  hiddenSnapshots: 'flux.hidden.snapshots.v1',
  searches: 'flux.searches.v1',
  collections: 'flux.collections.v1',
  matches: 'flux.matches.v1',
  library: 'flux.library.v1',
} as const

const AppContext = createContext<AppState | null>(null)

function normalizePreferences(saved: Partial<Preferences>): Preferences {
  const level = saved.familyLevel as string | undefined
  const familyLevel: FamilyLevel = level === 'kids'
    ? 'older'
    : level === 'teens'
      ? 'teen'
      : level === 'little' || level === 'older' || level === 'teen' || level === 'off'
        ? level
        : 'off'
  const { theme: _removedTheme, ...legacy } = saved as Partial<Preferences> & { theme?: unknown }
  const movyAccountCap = saved.movyAccountCap === 1 || saved.movyAccountCap === 2 || saved.movyAccountCap === 3
    ? saved.movyAccountCap
    : defaultPreferences.movyAccountCap
  return {
    ...defaultPreferences,
    ...legacy,
    // Older Beta builds used two levels; map them onto the reference app's four.
    familyLevel,
    movyAccountCap,
  }
}

function usePersistedJson<T>(key: string, value: T) {
  const initialRef = useRef(value)
  useEffect(() => {
    if (initialRef.current === value) return
    initialRef.current = value
    writeJson(key, value)
  }, [key, value])
}

function watchMetaValue(): WatchMeta {
  const saved = readJson<Partial<WatchMeta>>(KEYS.watchMeta, {})
  return {
    updatedAt: saved.updatedAt && typeof saved.updatedAt === 'object' ? saved.updatedAt : {},
    removedAt: saved.removedAt && typeof saved.removedAt === 'object' ? saved.removedAt : {},
  }
}

function pebblyConnectionValue(): PebblyConnection {
  const saved = readJson<Partial<PebblyConnection>>(KEYS.pebbly, {})
  return {
    url: typeof saved.url === 'string' && saved.url ? saved.url : PEBBLY_URL,
    token: typeof saved.token === 'string' ? saved.token : '',
    lastSyncAt: typeof saved.lastSyncAt === 'number' ? saved.lastSyncAt : null,
  }
}

function pebblyIdentity(title: Title): { key: string; tmdbId: number; mediaType: 'movie' | 'tv' } | null {
  const tmdbId = title.tmdbId || parseOnlineId(title.id)?.tmdbId || 0
  if (!tmdbId) return null
  const mediaType = title.kind === 'series' ? 'tv' : 'movie'
  return { key: `${mediaType}:${tmdbId}`, tmdbId, mediaType }
}

function pebblyPushItem(
  title: Title | undefined,
  identity: { tmdbId: number; mediaType: 'movie' | 'tv' },
  inWatchlist: boolean,
  status?: WatchStatus,
): PebblyPushItem {
  return {
    tmdbId: identity.tmdbId,
    mediaType: identity.mediaType,
    inWatchlist,
    ...(inWatchlist && status ? { progressStatus: status } : {}),
    ...(title?.name ? { title: title.name } : {}),
    ...(title?.posterPath ? { image: posterUrl(title.posterPath) } : {}),
    ...(title?.rating ? { rating: title.rating } : {}),
    ...(title?.releaseDate ? { releaseDate: title.releaseDate } : {}),
    ...(title?.overview ? { overview: title.overview } : {}),
  }
}

function mergeTitlesById(current: Title[], incoming: Title[]): Title[] {
  if (!incoming.length) return current
  const byId = new Map<string, Title>()
  for (const title of current) byId.set(title.id, title)
  for (const title of incoming) byId.set(title.id, title)
  return Array.from(byId.values())
}

export function AppProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<Preferences>(() =>
    normalizePreferences(readJson<Partial<Preferences>>(KEYS.preferences, {})),
  )
  const [progress, setProgressState] = useState<Record<string, Progress>>(() =>
    readJson<Record<string, Progress>>(KEYS.progress, {}),
  )
  const [watchlist, setWatchlist] = useState<string[]>(() => readJson(KEYS.watchlist, []))
  const [watchStatuses, setWatchStatuses] = useState<Record<string, WatchStatus>>(() => {
    const saved = readJson<Record<string, unknown>>(KEYS.watchStatuses, {})
    return Object.fromEntries(watchlist.map((id) => [id, isWatchStatus(saved[id]) ? saved[id] : 'watch-later']))
  })
  const [watchMeta, setWatchMeta] = useState<WatchMeta>(watchMetaValue)
  const [pebbly, setPebbly] = useState<PebblyConnection>(pebblyConnectionValue)
  const [pebblyPhase, setPebblyPhase] = useState<PebblyPhase>(() => pebbly.token ? 'connected' : 'off')
  const [pebblyError, setPebblyError] = useState('')
  const [hidden, setHidden] = useState<string[]>(() => readJson(KEYS.hidden, []))
  const [hiddenSnapshots, setHiddenSnapshots] = useState<Record<string, HiddenSnapshot>>(() => readJson(KEYS.hiddenSnapshots, {}))
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readJson(KEYS.searches, []))
  const [customCollections, setCustomCollections] = useState<CustomCollection[]>(() => readJson(KEYS.collections, []))
  const [matches, setMatches] = useState<Record<string, LocalMatch>>(() => readJson(KEYS.matches, {}))
  const [localCatalogRevision, setLocalCatalogRevision] = useState(0)
  const [libraryRoots, setLibraryRoots] = useState<LibraryRoot[]>(() => readJson(KEYS.library, []))
  const [serverSession, setServerSessionState] = useState<ServerSession | null>(() => getServerSession())
  const [serverHome, setServerHome] = useState<ServerHome | null>(null)
  const [serverTitles, setServerTitlesState] = useState<Title[]>([])
  const [serverTmdbCollections, setServerTmdbCollections] = useState<ServerTmdbCollection[]>([])
  const [serverStatus, setServerStatus] = useState<'disconnected' | 'loading' | 'connected' | 'error'>(
    () => (getServerSession() ? 'loading' : 'disconnected'),
  )
  const [serverError, setServerError] = useState('')
  const serverRequestRef = useRef(0)
  const pebblyRef = useRef(pebbly)
  pebblyRef.current = pebbly

  usePersistedJson(KEYS.preferences, preferences)
  usePersistedJson(KEYS.progress, progress)
  usePersistedJson(KEYS.watchlist, watchlist)
  usePersistedJson(KEYS.watchStatuses, watchStatuses)
  usePersistedJson(KEYS.watchMeta, watchMeta)
  usePersistedJson(KEYS.pebbly, pebbly)
  usePersistedJson(KEYS.hidden, hidden)
  usePersistedJson(KEYS.hiddenSnapshots, hiddenSnapshots)
  usePersistedJson(KEYS.searches, recentSearches)
  usePersistedJson(KEYS.collections, customCollections)
  usePersistedJson(KEYS.matches, matches)
  usePersistedJson(KEYS.library, libraryRoots)

  const setPreference = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }))
  }, [])

  const applyServer = useCallback(async (session: ServerSession) => {
    const requestId = ++serverRequestRef.current
    const isCurrent = () => serverRequestRef.current === requestId
    setServerStatus('loading')
    setServerError('')

    const ingestTitles = (items: Title[]) => {
      if (!items.length || !isCurrent()) return
      setServerTitlesState((current) => mergeTitlesById(current, items))
      const seeded: Record<string, Progress> = {}
      for (const title of items) {
        if (!title.serverWatch || title.serverWatch.duration <= 0) continue
        seeded[title.id] = {
          position: title.serverWatch.position,
          duration: title.serverWatch.duration,
        }
      }
      if (Object.keys(seeded).length > 0) {
        setProgressState((current) => ({ ...seeded, ...current }))
      }
    }

    const handleUnauthorized = async () => {
      if (!isCurrent()) return
      serverRequestRef.current += 1
      await disconnectServerSession()
      setServerSessionState(null)
      setServerHome(null)
      setServerTitlesState([])
      setServerStatus('disconnected')
      setServerError('The server session expired. Sign in again to browse its library.')
      setPreferences((current) => current.connected ? { ...current, connected: false } : current)
    }

    let homeLoaded = false
    let titlesLoaded = false

    const homePromise = loadServerHome(session).then((home) => {
      if (!isCurrent()) return
      homeLoaded = true
      setServerHome(home)
      ingestTitles([
        ...home.rows.flatMap((row) => row.items),
        ...(home.featured ? [home.featured] : []),
      ])
      setServerStatus('connected')
    })

    const titlesPromise = loadServerTitles(session).then((titles) => {
      if (!isCurrent()) return
      titlesLoaded = true
      ingestTitles(titles)
    })

    const watchlistPromise = loadServerWatchlist(session).then((watchItems) => {
      if (!isCurrent()) return
      ingestTitles(watchItems)
      if (watchItems.length) {
        setWatchlist((current) => {
          const next = [...current]
          for (const title of watchItems) if (!next.includes(title.id)) next.unshift(title.id)
          return next.length === current.length ? current : next
        })
      }
    })

    const results = await Promise.allSettled([homePromise, titlesPromise, watchlistPromise])
    if (!isCurrent()) return

    const rejected = results.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected')
    const unauthorized = rejected.find((entry) => entry.reason instanceof ServerUnauthorizedError)
    if (unauthorized) {
      await handleUnauthorized()
      return
    }
    if (!homeLoaded && !titlesLoaded) {
      const firstError = rejected[0]?.reason
      setServerStatus('error')
      setServerError(firstError instanceof Error ? firstError.message : 'Could not load the server library.')
      return
    }
    if (homeLoaded || titlesLoaded) {
      setServerStatus('connected')
    }
  }, [])

  useEffect(() => {
    const session = getServerSession()
    if (!session) {
      setPreferences((current) => current.connected ? { ...current, connected: false } : current)
      return
    }
    setPreferences((current) =>
      current.connected && current.serverUrl === session.address
        ? current
        : { ...current, connected: true, serverUrl: session.address },
    )
    void applyServer(session)
    // Restore the paired server once when the app starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connectServer = useCallback(async (address: string, auth: ServerAuth) => {
    serverRequestRef.current += 1
    setServerStatus('loading')
    setServerError('')
    try {
      const session = await authenticateServer(address, auth)
      await connectServerSession(session)
      setServerSessionState(session)
      setPreferences((current) => ({ ...current, connected: true, serverUrl: session.address }))
      await applyServer(session)
    } catch (error) {
      setServerStatus('error')
      setServerError(error instanceof Error ? error.message : 'Could not connect to the server.')
      throw error
    }
  }, [applyServer])

  const refreshServer = useCallback(async () => {
    if (!serverSession) return
    await applyServer(serverSession)
  }, [serverSession, applyServer])

  const disconnectServer = useCallback(async () => {
    serverRequestRef.current += 1
    await disconnectServerSession()
    setServerSessionState(null)
    setServerHome(null)
    setServerTitlesState([])
    setServerStatus('disconnected')
    setServerError('')
    setPreferences((current) => current.connected ? { ...current, connected: false } : current)
  }, [])

  const pushPebbly = useCallback((id: string, inWatchlist: boolean, status?: WatchStatus) => {
    const connection = pebblyRef.current
    if (!connection.token) return
    const title = getTitle(id)
    const parsed = parseOnlineId(id)
    const identity = title ? pebblyIdentity(title) : parsed
      ? { key: `${parsed.kind}:${parsed.tmdbId}`, tmdbId: parsed.tmdbId, mediaType: parsed.kind }
      : null
    if (!identity) return
    void pushPebblyWatchlist(connection.url, connection.token, [
      pebblyPushItem(title, identity, inWatchlist, status),
    ]).then(() => {
      setPebbly((current) => ({ ...current, lastSyncAt: Date.now() }))
      setPebblyPhase('connected')
      setPebblyError('')
    }).catch((error) => {
      setPebblyPhase('error')
      setPebblyError(error instanceof Error ? error.message : 'Could not sync with Pebbly.')
    })
  }, [])

  const setWatchStatus = useCallback((id: string, status: WatchStatus) => {
    const alreadyListed = watchlist.includes(id)
    setWatchlist((current) => current.includes(id) ? current : [id, ...current])
    setWatchStatuses((current) => current[id] === status ? current : { ...current, [id]: status })
    setWatchMeta((current) => {
      const removedAt = { ...current.removedAt }
      delete removedAt[id]
      return { updatedAt: { ...current.updatedAt, [id]: Date.now() }, removedAt }
    })
    const title = getTitle(id)
    if (!alreadyListed) {
      if (title?.source === 'server' && title.server && serverSession) {
        void setServerWatchlist(serverSession, title.server.itemId, true).catch(() => {})
      }
    }
    pushPebbly(id, true, status)
  }, [watchlist, serverSession, pushPebbly])

  const removeWatchlist = useCallback((id: string) => {
    if (!watchlist.includes(id)) return
    setWatchlist((current) => current.filter((entry) => entry !== id))
    setWatchStatuses((current) => {
      if (!current[id]) return current
      const next = { ...current }
      delete next[id]
      return next
    })
    setWatchMeta((current) => {
      const updatedAt = { ...current.updatedAt }
      delete updatedAt[id]
      return { updatedAt, removedAt: { ...current.removedAt, [id]: Date.now() } }
    })
    const title = getTitle(id)
    if (title?.source === 'server' && title.server && serverSession) {
      void setServerWatchlist(serverSession, title.server.itemId, false).catch(() => {})
    }
    pushPebbly(id, false)
  }, [watchlist, serverSession, pushPebbly])

  // Remote sync can add or remove watchlist ids without going through the actions above.
  useEffect(() => {
    setWatchStatuses((current) => {
      const ids = new Set(watchlist)
      let changed = false
      const next: Record<string, WatchStatus> = {}
      for (const id of watchlist) {
        if (current[id]) next[id] = current[id]
        else {
          next[id] = 'watch-later'
          changed = true
        }
      }
      for (const id of Object.keys(current)) if (!ids.has(id)) changed = true
      return changed ? next : current
    })
  }, [watchlist])

  const isWatchlisted = useCallback((id: string) => watchlist.includes(id), [watchlist])
  const watchStatusFor = useCallback(
    (id: string) => watchlist.includes(id) ? watchStatuses[id] ?? 'watch-later' : null,
    [watchlist, watchStatuses],
  )

  const setProgress = useCallback((id: string, next: Progress) => {
    setProgressState((current) => ({ ...current, [id]: next }))
  }, [])

  const progressFor = useCallback((id: string) => progress[id], [progress])

  const toggleHidden = useCallback((id: string) => {
    const hiding = !hidden.includes(id)
    if (hiding) {
      const title = getTitle(id)
      if (title) {
        setHiddenSnapshots((current) => ({
          ...current,
          [id]: {
            name: title.name,
            year: title.year,
            kind: title.kind,
            posterPath: title.posterPath,
          },
        }))
      }
    } else {
      setHiddenSnapshots((current) => {
        if (!current[id]) return current
        const next = { ...current }
        delete next[id]
        return next
      })
    }
    setHidden((current) => hiding ? [id, ...current] : current.filter((entry) => entry !== id))
  }, [hidden])

  const isHidden = useCallback((id: string) => hidden.includes(id), [hidden])

  const rememberSearch = useCallback((query: string) => {
    const trimmed = query.trim()
    if (!trimmed) return
    setRecentSearches((current) => [trimmed, ...current.filter((entry) => entry !== trimmed)].slice(0, 8))
  }, [])

  const isFamilyAllowed = useCallback((title: Title) =>
    familyAllows(title.certification, preferences.familyLevel, preferences.familyBlockUnrated),
  [preferences.familyLevel, preferences.familyBlockUnrated])

  const createCollection = useCallback((name: string, titleIds: string[] = []) => {
    const id = `collection-${Date.now()}-${Math.random().toString(36).slice(2)}`
    setCustomCollections((current) => [...current, { id, name, titleIds }])
    return id
  }, [])

  const renameCollection = useCallback((id: string, name: string) => {
    setCustomCollections((current) => current.map((entry) => entry.id === id ? { ...entry, name } : entry))
  }, [])

  const deleteCollection = useCallback((id: string) => {
    setCustomCollections((current) => current.filter((entry) => entry.id !== id))
  }, [])

  const addToCollection = useCallback((id: string, titleId: string) => {
    setCustomCollections((current) => current.map((entry) =>
      entry.id === id && !entry.titleIds.includes(titleId)
        ? { ...entry, titleIds: [...entry.titleIds, titleId] }
        : entry,
    ))
  }, [])

  const removeFromCollection = useCallback((id: string, titleId: string) => {
    setCustomCollections((current) => current.map((entry) =>
      entry.id === id ? { ...entry, titleIds: entry.titleIds.filter((value) => value !== titleId) } : entry,
    ))
  }, [])

  const localTitles = useMemo(() => createScannedTitles(libraryRoots, matches), [libraryRoots, matches])
  useMemo(() => setScannedTitles(localTitles), [localTitles])
  useMemo(() => setCatalogServerTitles(serverTitles), [serverTitles])

  const libraryTitles = useMemo(() => {
    if (preferences.mode === 'online' || preferences.source === 'online') return []
    return [
      ...(preferences.source === 'server' ? [] : localTitles),
      ...(preferences.source === 'device' ? [] : serverTitles),
    ]
  }, [localTitles, serverTitles, preferences.mode, preferences.source])

  useEffect(() => {
    setServerTmdbCollections([])
    if (!serverSession || serverStatus !== 'connected' || preferences.mode === 'online' ||
      preferences.source === 'device' || preferences.source === 'online' || preferences.familyLevel !== 'off') return
    let active = true
    void loadServerTmdbCollections(serverSession).then((collections) => {
      if (active) setServerTmdbCollections(collections)
    }).catch(() => {})
    return () => { active = false }
  }, [serverSession, serverStatus, preferences.mode, preferences.source, preferences.familyLevel])

  const runPebblySync = useCallback(async (url: string, token: string) => {
    setPebblyPhase('syncing')
    setPebblyError('')
    try {
      const serverItems = await loadPebblyWatchlist(url, token)
      const serverByKey = new Map(serverItems.map((item) => [`${item.mediaType}:${item.tmdbId}`, item]))
      const nextWatchlist = [...watchlist]
      const nextStatuses = { ...watchStatuses }
      const nextMeta: WatchMeta = {
        updatedAt: { ...watchMeta.updatedAt },
        removedAt: { ...watchMeta.removedAt },
      }
      const pushes = new Map<string, PebblyPushItem>()

      const titleFor = (item: Pick<PebblyItem, 'tmdbId' | 'mediaType'>) =>
        localTitles.find((title) => title.tmdbId === item.tmdbId && (title.kind === 'series') === (item.mediaType === 'tv')) ??
        getTitle(onlineId(item.mediaType, item.tmdbId))

      const queuePush = (
        id: string,
        identity: { key: string; tmdbId: number; mediaType: 'movie' | 'tv' },
        inWatchlist: boolean,
        status?: WatchStatus,
      ) => {
        pushes.set(identity.key, pebblyPushItem(getTitle(id), identity, inWatchlist, status))
      }

      const addFromServer = (id: string, status: WatchStatus, updatedAt: number) => {
        if (!nextWatchlist.includes(id)) nextWatchlist.unshift(id)
        nextStatuses[id] = status
        nextMeta.updatedAt[id] = updatedAt
        delete nextMeta.removedAt[id]
      }

      const removeFromServer = (id: string, updatedAt: number) => {
        const index = nextWatchlist.indexOf(id)
        if (index >= 0) nextWatchlist.splice(index, 1)
        delete nextStatuses[id]
        delete nextMeta.updatedAt[id]
        nextMeta.removedAt[id] = updatedAt
      }

      for (const item of serverItems) {
        const identity = {
          key: `${item.mediaType}:${item.tmdbId}`,
          tmdbId: item.tmdbId,
          mediaType: item.mediaType,
        }
        const title = titleFor(item)
        const id = title?.id ?? onlineId(item.mediaType, item.tmdbId)
        const listed = watchlist.includes(id)
        const localUpdated = watchMeta.updatedAt[id] ?? 0
        const removedAt = watchMeta.removedAt[id] ?? 0

        if (item.inWatchlist) {
          if (listed && localUpdated > item.updatedAt) {
            queuePush(id, identity, true, watchStatuses[id] ?? 'watch-later')
            continue
          }
          if (!listed && removedAt > item.updatedAt) {
            queuePush(id, identity, false)
            continue
          }
          addFromServer(id, isWatchStatus(item.progressStatus) ? item.progressStatus : 'watch-later', item.updatedAt)
          continue
        }

        if (listed && localUpdated > item.updatedAt) {
          queuePush(id, identity, true, watchStatuses[id] ?? 'watch-later')
        } else if (listed) {
          removeFromServer(id, item.updatedAt)
        }
      }

      for (const id of watchlist) {
        const title = getTitle(id)
        const parsed = parseOnlineId(id)
        const identity = title ? pebblyIdentity(title) : parsed
          ? { key: `${parsed.kind}:${parsed.tmdbId}`, tmdbId: parsed.tmdbId, mediaType: parsed.kind }
          : null
        if (!identity || serverByKey.has(identity.key)) continue
        queuePush(id, identity, true, watchStatuses[id] ?? 'watch-later')
      }

      setWatchlist(nextWatchlist)
      setWatchStatuses(nextStatuses)
      setWatchMeta(nextMeta)
      if (pushes.size) {
        await pushPebblyWatchlist(url, token, Array.from(pushes.values()))
      }
      setPebbly((current) => ({ ...current, url, lastSyncAt: Date.now() }))
      setPebblyPhase('connected')
      setPebblyError('')
    } catch (error) {
      setPebblyPhase('error')
      setPebblyError(error instanceof Error ? error.message : 'Could not sync with Pebbly.')
      throw error
    }
  }, [watchlist, watchStatuses, watchMeta, localTitles])

  const connectPebbly = useCallback(async (url: string, token: string) => {
    const base = pebblyBaseUrl(url)
    const trimmed = token.trim()
    if (!trimmed) throw new Error('Enter a device token from Pebbly.')
    setPebblyPhase('connecting')
    setPebblyError('')
    try {
      await runPebblySync(base, trimmed)
      setPebbly({ url: base, token: trimmed, lastSyncAt: Date.now() })
      setPebblyPhase('connected')
    } catch (error) {
      setPebblyPhase('error')
      setPebblyError(error instanceof Error ? error.message : 'Could not connect to Pebbly.')
      throw error
    }
  }, [runPebblySync])

  const syncPebbly = useCallback(async () => {
    const connection = pebblyRef.current
    if (!connection.token) return
    await runPebblySync(connection.url, connection.token)
  }, [runPebblySync])

  const disconnectPebbly = useCallback(() => {
    setPebbly((current) => ({ ...current, token: '', lastSyncAt: null }))
    setPebblyPhase('off')
    setPebblyError('')
  }, [])

  const pebblyStarted = useRef(false)
  useEffect(() => {
    if (pebblyStarted.current) return
    pebblyStarted.current = true
    const connection = pebblyRef.current
    if (connection.token) void runPebblySync(connection.url, connection.token).catch(() => {})
  }, [runPebblySync])

  const [onlineCatalogRevision, setOnlineCatalogRevision] = useState(0)
  const savedOnlineIds = useMemo(() => [...new Set([
    ...watchlist, ...hidden, ...Object.keys(progress), ...customCollections.flatMap((entry) => entry.titleIds),
  ])].filter((id) => parseOnlineId(id) && !getTitle(id)).join(','), [watchlist, hidden, progress, customCollections])
  useEffect(() => {
    if (!savedOnlineIds) return
    let active = true
    void Promise.allSettled(savedOnlineIds.split(',').map(loadOnlineTitle)).then(() => {
      if (active) setOnlineCatalogRevision((revision) => revision + 1)
    })
    return () => { active = false }
  }, [savedOnlineIds])

  const addLibraryFolder = useCallback(async (kind: LibraryFolderKind = 'movies', replaceUri?: string) => {
    const root = await pickLibraryFolder(kind)
    if (!root) return false
    setLibraryRoots((current) => [...current.filter((entry) => entry.uri !== root.uri && entry.uri !== replaceUri), root])
    setLocalCatalogRevision((revision) => revision + 1)
    const identified = preferences.metadataEnabled ? await matchScannedRoots([root], matches) : {}
    setMatches((current) => mergeScannedMatches(current, identified))
    return true
  }, [matches, preferences.metadataEnabled])

  const refreshLibrary = useCallback(async (uri?: string) => {
    const targets = uri ? libraryRoots.filter((entry) => entry.uri === uri) : libraryRoots
    const refreshed = await Promise.all(targets.map((entry) => refreshLibraryFolder(entry.uri, entry.kind ?? 'movies')))
    const available = refreshed.filter((entry): entry is LibraryRoot => Boolean(entry))
    const byUri = new Map(available.map((entry) => [entry.uri, entry]))
    setLibraryRoots((current) => current.map((entry) => byUri.get(entry.uri) ?? entry))
    setLocalCatalogRevision((revision) => revision + 1)
    const identified = preferences.metadataEnabled ? await matchScannedRoots(available, matches) : {}
    setMatches((current) => mergeScannedMatches(current, identified))
    return {
      scanned: byUri.size,
      videos: [...byUri.values()].reduce((count, root) => count + root.files.length, 0),
      unavailable: targets.filter((root) => !byUri.has(root.uri)).map((root) => root.uri),
      missing: targets.reduce((count, root) => {
        const updated = byUri.get(root.uri)
        if (!updated) return count
        const found = new Set(updated.files.map((file) => file.uri))
        return count + root.files.filter((file) => !found.has(file.uri)).length
      }, 0),
    }
  }, [libraryRoots, matches, preferences.metadataEnabled])

  const registerDownloadedFolder = useCallback(async (uri: string, kind: LibraryFolderKind) => {
    const root = await refreshLibraryFolder(uri, kind)
    if (!root) throw new Error('Choose the download folder again to restore access.')
    setLibraryRoots((current) => [...current.filter((entry) => entry.uri !== uri), root])
    setLocalCatalogRevision((revision) => revision + 1)
    if (preferences.metadataEnabled) {
      const identified = await matchScannedRoots([root], matches)
      setMatches((current) => mergeScannedMatches(current, identified))
    }
  }, [matches, preferences.metadataEnabled])

  const removeLibraryFolder = useCallback((uri: string) => {
    setLibraryRoots((current) => current.filter((entry) => entry.uri !== uri))
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const deleteLibraryFile = useCallback(async (rootUri: string, fileUri: string) => {
    await nativeLibrary().deleteVideo(rootUri, fileUri)
    setLibraryRoots((roots) => roots.map((root) => ({
      ...root, files: root.files.filter((file) => file.uri !== fileUri),
    })))
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const setLibraryFolderKind = useCallback((uri: string, kind: LibraryFolderKind) => {
    setLibraryRoots((current) => current.map((entry) => entry.uri === uri ? { ...entry, kind } : entry))
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const applyLocalMatch = useCallback((id: string, match: LocalMatch) => {
    setMatches((current) => ({ ...current, [id]: match }))
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const applyFolderSeriesMatch = useCallback((rootUri: string, directory: string, match: LocalMatch) => {
    setLibraryRoots((current) => current.map((entry) => entry.uri === rootUri ? { ...entry, kind: 'tv' } : entry))
    const seriesId = scannedSeriesId(rootUri, directory)
    setMatches((current) => ({ ...current, [seriesId]: { ...match, kind: 'series' } }))
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const clearLocalMatch = useCallback((id: string) => {
    setMatches((current) => {
      if (!current[id]) return current
      const next = { ...current }
      delete next[id]
      return next
    })
    setLocalCatalogRevision((revision) => revision + 1)
  }, [])

  const moveCollectionTitle = useCallback((id: string, titleId: string, direction: -1 | 1) => {
    setCustomCollections((current) => current.map((entry) => {
      if (entry.id !== id) return entry
      const titleIds = [...entry.titleIds]
      const from = titleIds.indexOf(titleId)
      const to = from + direction
      if (from < 0 || to < 0 || to >= titleIds.length) return entry
      ;[titleIds[from], titleIds[to]] = [titleIds[to]!, titleIds[from]!]
      return { ...entry, titleIds }
    }))
  }, [])

  setMetadataPreferences(preferences.metadataLanguage, preferences.metadataRegion)
  setPosterSize(preferences.posterSize)

  const value = useMemo<AppState>(() => ({
    preferences,
    progress,
    watchlist,
    watchStatuses,
    pebbly,
    pebblyPhase,
    pebblyError,
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    matches,
    libraryRoots,
    localTitles,
    libraryTitles,
    onlineCatalogRevision,
    localCatalogRevision,
    serverSession,
    serverHome,
    serverTitles,
    serverTmdbCollections,
    serverStatus,
    serverError,
    connectServer,
    disconnectServer,
    refreshServer,
    setPreference,
    setWatchStatus,
    removeWatchlist,
    isWatchlisted,
    watchStatusFor,
    connectPebbly,
    disconnectPebbly,
    syncPebbly,
    setProgress,
    progressFor,
    toggleHidden,
    isHidden,
    rememberSearch,
    isFamilyAllowed,
    createCollection,
    renameCollection,
    deleteCollection,
    addToCollection,
    removeFromCollection,
    moveCollectionTitle,
    addLibraryFolder,
    refreshLibrary,
    registerDownloadedFolder,
    removeLibraryFolder,
    deleteLibraryFile,
    setLibraryFolderKind,
    applyLocalMatch,
    applyFolderSeriesMatch,
    clearLocalMatch,
  }), [
    preferences,
    progress,
    watchlist,
    watchStatuses,
    pebbly,
    pebblyPhase,
    pebblyError,
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    matches,
    libraryRoots,
    localTitles,
    libraryTitles,
    onlineCatalogRevision,
    localCatalogRevision,
    serverSession,
    serverHome,
    serverTitles,
    serverTmdbCollections,
    serverStatus,
    serverError,
    connectServer,
    disconnectServer,
    refreshServer,
    setPreference,
    setWatchStatus,
    removeWatchlist,
    isWatchlisted,
    watchStatusFor,
    connectPebbly,
    disconnectPebbly,
    syncPebbly,
    setProgress,
    progressFor,
    toggleHidden,
    isHidden,
    rememberSearch,
    isFamilyAllowed,
    createCollection,
    renameCollection,
    deleteCollection,
    addToCollection,
    removeFromCollection,
    moveCollectionTitle,
    addLibraryFolder,
    refreshLibrary,
    registerDownloadedFolder,
    removeLibraryFolder,
    deleteLibraryFile,
    setLibraryFolderKind,
    applyLocalMatch,
    applyFolderSeriesMatch,
    clearLocalMatch,
  ])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp must be used inside AppProvider')
  return value
}
