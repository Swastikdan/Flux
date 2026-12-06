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
  mediaKey,
  registerOnlineTitle,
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
import { readJson, readText, removeValue, writeJson, writeText } from '@/storage'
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
import { isWatchMood, isWatchStatus, type WatchMood, type WatchStatus } from '@/watchlist'
import {
  PEBBLY_LINK_KEY,
  PEBBLY_URL,
  loadPebblyWatchlist,
  loadPebblyCollections,
  parsePebblyLink,
  PebblyResponseError,
  type PebblyCollection,
  type PebblyCollectionChange,
  type PebblyTitle,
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

export function canPlayOnline(preferences: Preferences) {
  return preferences.mode === 'online' ||
    (preferences.mode === 'hybrid' && ['all', 'online'].includes(preferences.source))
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
  readonly?: boolean
}

export type HiddenSnapshot = {
  name: string
  year: number
  kind: 'movie' | 'series'
  posterPath: string
}

type PebblyWatchlist = {
  items: PebblyItem[]
  pending: PebblyPushItem[]
  collections?: PebblyCollection[]
  collectionQueue?: PebblyCollectionChange[]
}

const emptyPebblyWatchlist: PebblyWatchlist = { items: [], pending: [] }

export type PebblyConnection = {
  url: string
  token: string
  lastSyncAt: number | null
}

export type PebblyPhase = 'off' | 'connecting' | 'syncing' | 'connected' | 'error'

type AppState = {
  preferences: Preferences
  online: boolean
  progress: Record<string, Progress>
  watchlist: string[]
  watchStatuses: Record<string, WatchStatus>
  moods: Record<string, WatchMood | null>
  pebbly: PebblyConnection
  pebblyPhase: PebblyPhase
  pebblyError: string
  collectionsSynced: boolean
  hidden: string[]
  hiddenSnapshots: Record<string, HiddenSnapshot>
  recentSearches: string[]
  customCollections: CustomCollection[]
  matches: Record<string, LocalMatch>
  libraryRoots: LibraryRoot[]
  localTitles: Title[]
  libraryTitles: Title[]
  libraryCatalog: Title[]
  onlineCatalogRevision: number
  localCatalogRevision: number
  hydrateOnlineTitles: (ids: string[]) => void
  serverSession: ServerSession | null
  serverHome: ServerHome | null
  serverTitles: Title[]
  serverTmdbCollections: ServerTmdbCollection[]
  requestServerCollections: () => void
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
  moodFor: (id: string) => WatchMood | null
  setMood: (id: string, mood: WatchMood | null) => void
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
  familyLevel: 'off',
  familyBlockUnrated: true,
  familyRegion: 'US',
  familyPin: '',
  metadataLanguage: 'en-US',
  metadataRegion: 'US',
  posterSize: 'w500',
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
  moods: 'flux.watchlist.moods.v1',
  pebblyWatchlist: 'flux.pebbly.watchlist.v1',
  pebbly: 'flux.pebbly.v1',
  hidden: 'flux.hidden.v1',
  hiddenSnapshots: 'flux.hidden.snapshots.v1',
  searches: 'flux.searches.v1',
  collections: 'flux.collections.v1',
  savedTitles: 'flux.saved-titles.v1',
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
  const {
    theme: _savedTheme,
    downloadQuality: _removedDownloadQuality,
    downloadsOnWifiOnly: _removedDownloadsOnWifiOnly,
    movyAutoCreateAccount: _removedMovyAutoCreate,
    movyAccountCap: _removedMovyAccountCap,
    ...legacy
  } = saved as Partial<Preferences> & {
    theme?: unknown
    downloadQuality?: unknown
    downloadsOnWifiOnly?: unknown
    movyAutoCreateAccount?: unknown
    movyAccountCap?: unknown
  }
  return {
    ...defaultPreferences,
    ...legacy,
    // Older Beta builds used two levels; map them onto the reference app's four.
    familyLevel,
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

function pebblyConnectionValue(): PebblyConnection {
  const saved = readJson<Partial<PebblyConnection>>(KEYS.pebbly, {})
  return {
    url: typeof saved.url === 'string' && saved.url ? saved.url : PEBBLY_URL,
    token: typeof saved.token === 'string' ? saved.token : '',
    lastSyncAt: typeof saved.lastSyncAt === 'number' ? saved.lastSyncAt : null,
  }
}

function pebblyIdentity(id: string): Pick<PebblyItem, 'tmdbId' | 'mediaType'> | null {
  const title = getTitle(id)
  if (title?.tmdbId) return { tmdbId: title.tmdbId, mediaType: title.kind === 'series' ? 'tv' : 'movie' }
  const parsed = parseOnlineId(id)
  return parsed ? { tmdbId: parsed.tmdbId, mediaType: parsed.kind } : null
}

function pebblyKey(item: Pick<PebblyItem, 'tmdbId' | 'mediaType'>) {
  return `${item.mediaType}:${item.tmdbId}`
}

function rememberPebblyTitle(item: PebblyItem | PebblyTitle) {
  const id = onlineId(item.mediaType, item.tmdbId)
  if (getTitle(id)) return
  const date = item.releaseDate
  registerOnlineTitle({
    id, tmdbId: item.tmdbId, source: 'online', kind: item.mediaType === 'tv' ? 'series' : 'movie',
    name: item.title || `${item.mediaType === 'tv' ? 'TV show' : 'Movie'} #${item.tmdbId}`, posterPath: item.image ?? '', year: Number(date?.slice(0, 4)) || 0,
    releaseDate: date ?? undefined, rating: item.rating ?? 0, overview: item.overview ?? '',
    certification: '', runtime: 0, genres: [], director: '', cast: [], country: '', collectionIds: [],
    addedAt: 'updatedAt' in item ? item.updatedAt : Date.now(),
  })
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
    ...(title?.name ? { title: title.name.slice(0, 500) } : {}),
    ...(title?.posterPath ? { image: posterUrl(title.posterPath).slice(0, 2048) } : {}),
    ...(title?.rating ? { rating: title.rating } : {}),
    ...(title?.releaseDate ? { releaseDate: title.releaseDate } : {}),
    ...(title?.overview ? { overview: title.overview.slice(0, 5000) } : {}),
  }
}

function collectionItem(id: string): PebblyTitle | null {
  const identity = pebblyIdentity(id)
  if (!identity) return null
  const { inWatchlist: _, ...item } = pebblyPushItem(getTitle(id), identity, true)
  return item
}

function applyCollectionChanges(
  collections: PebblyCollection[],
  changes: PebblyCollectionChange[],
) {
  const byId = new Map(collections.map((collection) => [collection.id, collection]))
  for (const change of changes) {
    const collection = byId.get(change.id)
    if (collection?.readonly) continue
    if (change.op === 'create' && !collection) {
      byId.set(change.id, { id: change.id, name: change.name, readonly: false, items: [] })
    }
    if (!collection) continue
    switch (change.op) {
      case 'rename':
        byId.set(change.id, { ...collection, name: change.name })
        break
      case 'delete':
        byId.delete(change.id)
        break
      case 'add':
        if (!collection.items.some((item) => pebblyKey(item) === pebblyKey(change.item))) {
          byId.set(change.id, { ...collection, items: [...collection.items, change.item] })
        }
        break
      case 'remove':
        byId.set(change.id, { ...collection, items: collection.items.filter((item) => pebblyKey(item) !== pebblyKey(change.item)) })
        break
      case 'reorder': {
        const positions = new Map(change.items.map((item, index) => [pebblyKey(item), index]))
        byId.set(change.id, { ...collection, items: [...collection.items].sort((a, b) =>
          (positions.get(pebblyKey(a)) ?? Infinity) - (positions.get(pebblyKey(b)) ?? Infinity)) })
        break
      }
    }
  }
  return [...byId.values()]
}

function pebblyWatchlistEqual(a: PebblyWatchlist, b: PebblyWatchlist): boolean {
  if (a === b) return true
  if (a.items.length !== b.items.length || a.pending.length !== b.pending.length) return false
  if ((a.collections?.length ?? -1) !== (b.collections?.length ?? -1)) return false
  if ((a.collectionQueue?.length ?? 0) !== (b.collectionQueue?.length ?? 0)) return false
  for (let i = 0; i < a.items.length; i += 1) {
    const x = a.items[i]!
    const y = b.items[i]!
    if (
      x.tmdbId !== y.tmdbId ||
      x.mediaType !== y.mediaType ||
      x.inWatchlist !== y.inWatchlist ||
      x.progressStatus !== y.progressStatus ||
      x.reaction !== y.reaction ||
      x.updatedAt !== y.updatedAt ||
      x.title !== y.title ||
      x.image !== y.image
    ) {
      return false
    }
  }
  return JSON.stringify(a.pending) === JSON.stringify(b.pending) &&
    JSON.stringify(a.collections) === JSON.stringify(b.collections) &&
    JSON.stringify(a.collectionQueue) === JSON.stringify(b.collectionQueue)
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
  const [online, setOnline] = useState(() => nativeLibrary().isOnline())
  useEffect(() => {
    const timer = setInterval(() => setOnline(nativeLibrary().isOnline()), 3000)
    return () => clearInterval(timer)
  }, [])
  const [progress, setProgressState] = useState<Record<string, Progress>>(() =>
    readJson<Record<string, Progress>>(KEYS.progress, {}),
  )
  const [deviceWatchlist, setWatchlist] = useState<string[]>(() => readJson(KEYS.watchlist, []))
  const [deviceWatchStatuses, setWatchStatuses] = useState<Record<string, WatchStatus>>(() => {
    const saved = readJson<Record<string, unknown>>(KEYS.watchStatuses, {})
    return Object.fromEntries(deviceWatchlist.map((id) => [id, isWatchStatus(saved[id]) ? saved[id] : 'watch-later']))
  })
  const [moods, setMoods] = useState<Record<string, WatchMood | null>>(() => {
    const saved = readJson<Record<string, unknown>>(KEYS.moods, {})
    return Object.fromEntries(
      Object.entries(saved)
        .filter(([, value]) => value === null || isWatchMood(value))
        .map(([id, value]) => [id, value === null ? null : value as WatchMood]),
    )
  })
  const [pebbly, setPebbly] = useState<PebblyConnection>(pebblyConnectionValue)
  const [pebblyPhase, setPebblyPhase] = useState<PebblyPhase>(() => pebbly.token ? 'connected' : 'off')
  const [pebblyError, setPebblyError] = useState('')
  const [pebblyWatchlist, setPebblyWatchlist] = useState<PebblyWatchlist>(() =>
    readJson(KEYS.pebblyWatchlist, emptyPebblyWatchlist))
  const pebblyWatchlistRef = useRef(pebblyWatchlist)
  const pebblySync = useRef<Promise<void> | null>(null)
  const pebblyGeneration = useRef(0)
  const [hidden, setHidden] = useState<string[]>(() => readJson(KEYS.hidden, []))
  const [hiddenSnapshots, setHiddenSnapshots] = useState<Record<string, HiddenSnapshot>>(() => readJson(KEYS.hiddenSnapshots, {}))
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readJson(KEYS.searches, []))
  const [cachedSavedTitles] = useState(() => {
    const saved = readJson<Title[]>(KEYS.savedTitles, [])
    for (const title of saved) if (!getTitle(title.id)) registerOnlineTitle(title)
    return saved
  })
  const [deviceCollections, setCustomCollections] = useState<CustomCollection[]>(() => readJson(KEYS.collections, []))
  const [matches, setMatches] = useState<Record<string, LocalMatch>>(() => readJson(KEYS.matches, {}))
  const [localCatalogRevision, setLocalCatalogRevision] = useState(0)
  const [libraryRoots, setLibraryRoots] = useState<LibraryRoot[]>(() => readJson(KEYS.library, []))
  const [serverSession, setServerSessionState] = useState<ServerSession | null>(() => getServerSession())
  const [serverHome, setServerHome] = useState<ServerHome | null>(null)
  const [serverTitles, setServerTitlesState] = useState<Title[]>([])
  const [serverTmdbCollections, setServerTmdbCollections] = useState<ServerTmdbCollection[]>([])
  const [serverCollectionsRequested, setServerCollectionsRequested] = useState(false)
  const requestServerCollections = useCallback(() => setServerCollectionsRequested(true), [])
  const serverCatalogEnabled = preferences.mode !== 'online' && ['all', 'server'].includes(preferences.source)
  const appliedServerSession = useRef<ServerSession | null>(null)
  const [serverStatus, setServerStatus] = useState<'disconnected' | 'loading' | 'connected' | 'error'>(
    () => (serverSession ? (serverCatalogEnabled ? 'loading' : 'connected') : 'disconnected'),
  )
  const [serverError, setServerError] = useState('')
  const serverRequestRef = useRef(0)
  const pebblyRef = useRef(pebbly)
  pebblyRef.current = pebbly

  usePersistedJson(KEYS.preferences, preferences)
  usePersistedJson(KEYS.progress, progress)
  usePersistedJson(KEYS.watchlist, deviceWatchlist)
  usePersistedJson(KEYS.watchStatuses, deviceWatchStatuses)
  usePersistedJson(KEYS.moods, moods)
  usePersistedJson(KEYS.pebbly, pebbly)
  usePersistedJson(KEYS.hidden, hidden)
  usePersistedJson(KEYS.hiddenSnapshots, hiddenSnapshots)
  usePersistedJson(KEYS.searches, recentSearches)
  usePersistedJson(KEYS.collections, deviceCollections)
  usePersistedJson(KEYS.matches, matches)
  usePersistedJson(KEYS.library, libraryRoots)

  const setPreference = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }))
  }, [])

  const applyServer = useCallback(async (session: ServerSession) => {
    appliedServerSession.current = session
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

    const homeResult = await loadServerHome(session).then((home) => {
      if (!isCurrent()) return
      homeLoaded = true
      setServerHome(home)
      ingestTitles([
        ...home.rows.flatMap((row) => row.items),
        ...(home.featured ? [home.featured] : []),
      ])
      setServerStatus('connected')
      return null
    }).catch((error: unknown) => error)
    if (!isCurrent()) return
    if (homeResult instanceof ServerUnauthorizedError) {
      await handleUnauthorized()
      return
    }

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

    const results = await Promise.allSettled([titlesPromise, watchlistPromise])
    if (!isCurrent()) return

    const rejected = results.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected')
    const unauthorized = rejected.find((entry) => entry.reason instanceof ServerUnauthorizedError)
    if (unauthorized) {
      await handleUnauthorized()
      return
    }
    if (!homeLoaded && !titlesLoaded) {
      const firstError = homeResult ?? rejected[0]?.reason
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
  }, [])

  useEffect(() => {
    if (serverCatalogEnabled && serverSession && appliedServerSession.current !== serverSession) {
      void applyServer(serverSession)
    }
  }, [applyServer, serverCatalogEnabled, serverSession])

  const connectServer = useCallback(async (address: string, auth: ServerAuth) => {
    serverRequestRef.current += 1
    setServerStatus('loading')
    setServerError('')
    try {
      const session = await authenticateServer(address, auth)
      await connectServerSession(session)
      const loading = applyServer(session)
      setServerSessionState(session)
      setPreferences((current) => ({ ...current, connected: true, serverUrl: session.address }))
      await loading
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

  const hiddenSet = useMemo(() => new Set(hidden), [hidden])
  const isHidden = useCallback((id: string) => hiddenSet.has(id), [hiddenSet])

  const rememberSearch = useCallback((query: string) => {
    const trimmed = query.trim()
    if (!trimmed) return
    setRecentSearches((current) => [trimmed, ...current.filter((entry) => entry !== trimmed)].slice(0, 8))
  }, [])

  const isFamilyAllowed = useCallback((title: Title) =>
    familyAllows(title.certification, preferences.familyLevel, preferences.familyBlockUnrated),
  [preferences.familyLevel, preferences.familyBlockUnrated])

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
    if (!serverCollectionsRequested || !serverSession || serverStatus !== 'connected' ||
      !serverCatalogEnabled || preferences.familyLevel !== 'off') return
    let active = true
    void loadServerTmdbCollections(serverSession).then((collections) => {
      if (active) setServerTmdbCollections(collections)
    }).catch(() => {})
    return () => { active = false }
  }, [serverCollectionsRequested, serverSession, serverStatus, serverCatalogEnabled, preferences.familyLevel])

  const storePebblyWatchlist = useCallback((next: PebblyWatchlist) => {
    if (pebblyWatchlistEqual(pebblyWatchlistRef.current, next)) return
    pebblyWatchlistRef.current = next
    writeJson(KEYS.pebblyWatchlist, next)
    setPebblyWatchlist(next)
  }, [])

  const syncPebbly = useCallback(async () => {
    const { url, token } = pebblyRef.current
    if (!token) return
    if (pebblySync.current) return pebblySync.current
    const generation = pebblyGeneration.current
    const operation = (async () => {
      setPebblyPhase('syncing')
      setPebblyError('')
      const isCurrent = () => pebblyGeneration.current === generation
      try {
        const items = await loadPebblyWatchlist(url, token)
        if (!isCurrent()) return
        storePebblyWatchlist({ ...pebblyWatchlistRef.current, items })
        while (isCurrent()) {
          const batch = pebblyWatchlistRef.current.pending.slice(0, 100)
          if (batch.length) {
            const items = await pushPebblyWatchlist(url, token, batch)
            if (!isCurrent()) return
            const current = pebblyWatchlistRef.current
            storePebblyWatchlist({ ...current, items, pending: current.pending.filter((item) => !batch.includes(item)) })
            continue
          }
          const change = pebblyWatchlistRef.current.collectionQueue?.[0]
          let collections: PebblyCollection[]
          try {
            collections = await loadPebblyCollections(url, token, change)
          } catch (error) {
            if (!isCurrent()) return
            if (change && error instanceof PebblyResponseError && [400, 403, 409].includes(error.status)) {
              const current = pebblyWatchlistRef.current
              storePebblyWatchlist({ ...current, collectionQueue: current.collectionQueue?.filter((item) => item !== change) })
            }
            throw error
          }
          if (!isCurrent()) return
          const current = pebblyWatchlistRef.current
          storePebblyWatchlist({ ...current, collections, collectionQueue: current.collectionQueue?.filter((item) => item !== change) })
          if (!current.pending.length && !current.collectionQueue?.some((item) => item !== change)) break
        }
        if (!isCurrent()) return
        setPebbly((current) => ({ ...current, lastSyncAt: Date.now() }))
        setPebblyPhase('connected')
      } catch (error) {
        if (!isCurrent()) return
        setPebblyPhase('error')
        setPebblyError(error instanceof Error ? error.message : 'Could not sync with Pebbly.')
        throw error
      }
    })()
    pebblySync.current = operation
    try {
      await operation
    } finally {
      if (pebblySync.current === operation) pebblySync.current = null
    }
  }, [storePebblyWatchlist])

  const connectPebbly = useCallback(async (url: string, token: string) => {
    const base = pebblyBaseUrl(url)
    const trimmed = token.trim()
    if (!trimmed) throw new Error('Enter a device token from Pebbly.')
    setPebblyPhase('connecting')
    setPebblyError('')
    try {
      const items = await loadPebblyWatchlist(base, trimmed)
      let collections: PebblyCollection[] | undefined
      try {
        collections = await loadPebblyCollections(base, trimmed)
      } catch (error) {
        if (!(error instanceof PebblyResponseError) || error.status !== 404) throw error
      }
      storePebblyWatchlist({ items, pending: [], collections })
      const next = { url: base, token: trimmed, lastSyncAt: Date.now() }
      pebblyGeneration.current += 1
      pebblyRef.current = next
      setPebbly(next)
      setPebblyPhase('connected')
    } catch (error) {
      setPebblyPhase('error')
      setPebblyError(error instanceof Error ? error.message : 'Could not connect to Pebbly.')
      throw error
    }
  }, [storePebblyWatchlist])

  // The Pebbly website hands the device token back through flux://pebbly. The
  // native shell stores that URL (Nitro has no incoming Linking event), so
  // consume it here and connect no matter which screen launched the app.
  useEffect(() => {
    let inFlight = false
    let lastAttempt = 0
    const consume = () => {
      // One attempt in flight, and at most one retry every 30s so a spotty
      // connection cannot turn the hand-off into a tight request loop.
      if (inFlight || Date.now() - lastAttempt < 30_000) return
      const raw = readText(PEBBLY_LINK_KEY)
      if (!raw) {
        lastAttempt = 0
        return
      }
      const link = parsePebblyLink(raw)
      removeValue(PEBBLY_LINK_KEY)
      if (!link) {
        setPebblyPhase('error')
        setPebblyError('The link from Pebbly was invalid. Try connecting again.')
        return
      }
      inFlight = true
      lastAttempt = Date.now()
      void connectPebbly(link.url, link.token)
        .catch(() => {
          // Keep the hand-off so a later attempt can finish once the network
          // is back; the user does not have to copy a token by hand.
          writeText(PEBBLY_LINK_KEY, raw)
        })
        .finally(() => {
          inFlight = false
        })
    }
    consume()
    const timer = setInterval(consume, 2000)
    return () => clearInterval(timer)
  }, [connectPebbly])

  useEffect(() => {
    if (!pebbly.token || !online) return
    const refresh = () => { void syncPebbly().catch(() => {}) }
    // Defer initial network/JSON sync past the first interactive Home frames.
    const initial = setTimeout(refresh, 350)
    const timer = setInterval(refresh, 60_000)
    return () => {
      clearTimeout(initial)
      clearInterval(timer)
    }
  }, [pebbly.token, online, syncPebbly])

  const pebblyItems = useMemo(() => {
    const byKey = new Map<string, PebblyItem | PebblyPushItem>()
    if (!pebbly.token) return byKey
    for (const item of pebblyWatchlist.items) {
      rememberPebblyTitle(item)
      byKey.set(pebblyKey(item), item)
    }
    for (const item of pebblyWatchlist.pending) {
      rememberPebblyTitle(item)
      byKey.set(pebblyKey(item), item)
    }
    return byKey
  }, [pebbly.token, pebblyWatchlist])

  const { watchlist, watchStatuses } = useMemo(() => {
    if (!pebbly.token) return { watchlist: deviceWatchlist, watchStatuses: deviceWatchStatuses }
    const localByKey = new Map([...serverTitles, ...localTitles].map((title) => [mediaKey(title), title]))
    const watchlist = deviceWatchlist.filter((id) => !pebblyIdentity(id))
    const watchStatuses = { ...deviceWatchStatuses }
    for (const [key, item] of pebblyItems) {
      if (!item.inWatchlist) continue
      const onlineTitleId = onlineId(item.mediaType, item.tmdbId)
      const id = preferences.mode === 'online' ? onlineTitleId : localByKey.get(key)?.id ?? onlineTitleId
      watchlist.push(id)
      watchStatuses[id] = isWatchStatus(item.progressStatus) ? item.progressStatus : 'watch-later'
    }
    return { watchlist, watchStatuses }
  }, [pebbly.token, pebblyItems, deviceWatchlist, deviceWatchStatuses, localTitles, serverTitles, preferences.mode])

  const watchStatusFor = useCallback((id: string) => {
    const identity = pebbly.token && pebblyIdentity(id)
    if (identity) {
      const item = pebblyItems.get(pebblyKey(identity))
      return item?.inWatchlist ? item.progressStatus ?? 'watch-later' : null
    }
    return watchlist.includes(id) ? watchStatuses[id] ?? 'watch-later' : null
  }, [pebbly.token, pebblyItems, watchlist, watchStatuses])

  const isWatchlisted = useCallback((id: string) => watchStatusFor(id) != null, [watchStatusFor])

  const moodFor = useCallback((id: string) => {
    // An explicit local choice, including clearing a Pebbly mood, wins.
    if (Object.prototype.hasOwnProperty.call(moods, id)) return moods[id] ?? null
    const identity = pebbly.token && pebblyIdentity(id)
    if (!identity) return null
    const reaction = pebblyItems.get(pebblyKey(identity))?.reaction
    return isWatchMood(reaction) ? reaction : null
  }, [moods, pebbly.token, pebblyItems])

  const setMood = useCallback((id: string, mood: WatchMood | null) => {
    setMoods((current) => ({ ...current, [id]: mood }))
  }, [])

  const updateWatchlist = useCallback((id: string, status: WatchStatus | null) => {
    const title = getTitle(id)
    const identity = pebblyRef.current.token && pebblyIdentity(id)
    if (identity) {
      const current = pebblyWatchlistRef.current
      const next = pebblyPushItem(title, identity, status != null, status ?? undefined)
      storePebblyWatchlist({
        ...current,
        pending: [...current.pending.filter((item) => pebblyKey(item) !== pebblyKey(next)), next],
      })
      void syncPebbly().catch(() => {})
      return
    }
    setWatchlist((current) => status ? [...new Set([id, ...current])] : current.filter((entry) => entry !== id))
    setWatchStatuses((current) => {
      const next = { ...current }
      if (status) next[id] = status
      else delete next[id]
      return next
    })
    if (title?.source === 'server' && title.server && serverSession && isWatchlisted(id) !== Boolean(status)) {
      void setServerWatchlist(serverSession, title.server.itemId, Boolean(status)).catch(() => {})
    }
  }, [isWatchlisted, serverSession, storePebblyWatchlist, syncPebbly])

  const setWatchStatus = useCallback((id: string, status: WatchStatus) => updateWatchlist(id, status), [updateWatchlist])
  const removeWatchlist = useCallback((id: string) => updateWatchlist(id, null), [updateWatchlist])

  const collectionsSynced = Boolean(pebbly.token && pebblyWatchlist.collections)
  const customCollections = useMemo<CustomCollection[]>(() => {
    if (!pebbly.token || !pebblyWatchlist.collections) return deviceCollections
    const localByKey = new Map([...serverTitles, ...localTitles].map((title) => [mediaKey(title), title.id]))
    return applyCollectionChanges(pebblyWatchlist.collections, pebblyWatchlist.collectionQueue ?? []).map((entry) => ({
      id: entry.id, name: entry.name, readonly: entry.readonly,
      titleIds: entry.items.map((item) => {
        rememberPebblyTitle(item)
        return (preferences.mode !== 'online' ? localByKey.get(pebblyKey(item)) : undefined) ?? onlineId(item.mediaType, item.tmdbId)
      }),
    }))
  }, [pebbly.token, pebblyWatchlist, deviceCollections, localTitles, serverTitles, preferences.mode])

  const pushCollectionChanges = useCallback((changes: PebblyCollectionChange[]) => {
    const current = pebblyWatchlistRef.current
    if (!pebblyRef.current.token || !current.collections) return false
    storePebblyWatchlist({ ...current, collectionQueue: [...(current.collectionQueue ?? []), ...changes] })
    void syncPebbly().catch(() => {})
    return true
  }, [storePebblyWatchlist, syncPebbly])

  const createCollection = useCallback((name: string, titleIds: string[] = []) => {
    const id = `collection-${Date.now()}-${Math.random().toString(36).slice(2)}`
    if (!pushCollectionChanges([
      { op: 'create', id, name },
      ...titleIds.flatMap((titleId): PebblyCollectionChange[] => {
        const item = collectionItem(titleId)
        return item ? [{ op: 'add', id, item }] : []
      }),
    ])) setCustomCollections((current) => [...current, { id, name, titleIds }])
    return id
  }, [pushCollectionChanges])

  const renameCollection = useCallback((id: string, name: string) => {
    if (pushCollectionChanges([{ op: 'rename', id, name }])) return
    setCustomCollections((current) => current.map((entry) => entry.id === id ? { ...entry, name } : entry))
  }, [pushCollectionChanges])

  const deleteCollection = useCallback((id: string) => {
    if (pushCollectionChanges([{ op: 'delete', id }])) return
    setCustomCollections((current) => current.filter((entry) => entry.id !== id))
  }, [pushCollectionChanges])

  const addToCollection = useCallback((id: string, titleId: string) => {
    const item = collectionItem(titleId)
    if (item && pushCollectionChanges([{ op: 'add', id, item }])) return
    if (pebblyRef.current.token && pebblyWatchlistRef.current.collections) return
    setCustomCollections((current) => current.map((entry) =>
      entry.id === id && !entry.titleIds.includes(titleId)
        ? { ...entry, titleIds: [...entry.titleIds, titleId] }
        : entry,
    ))
  }, [pushCollectionChanges])

  const removeFromCollection = useCallback((id: string, titleId: string) => {
    const item = collectionItem(titleId)
    if (item && pushCollectionChanges([{ op: 'remove', id, item }])) return
    if (pebblyRef.current.token && pebblyWatchlistRef.current.collections) return
    setCustomCollections((current) => current.map((entry) =>
      entry.id === id ? { ...entry, titleIds: entry.titleIds.filter((value) => value !== titleId) } : entry,
    ))
  }, [pushCollectionChanges])

  const [onlineCatalogRevision, setOnlineCatalogRevision] = useState(0)
  const hydratedOnlineRef = useRef(new Set<string>())
  const hydratingOnlineRef = useRef(new Set<string>())
  const hydrationGenerationRef = useRef(0)

  useEffect(() => {
    hydrationGenerationRef.current += 1
    hydratedOnlineRef.current.clear()
    hydratingOnlineRef.current.clear()
  }, [preferences.metadataLanguage, preferences.metadataRegion])

  const hydrateOnlineTitles = useCallback((ids: string[]) => {
    if (!online || !ids.length) return
    const targets: string[] = []
    for (const id of ids) {
      if (targets.length >= 20) break
      if (!parseOnlineId(id)) continue
      if (hydratedOnlineRef.current.has(id) || hydratingOnlineRef.current.has(id)) continue
      const existing = getTitle(id)
      const needsMetadata =
        !existing ||
        !existing.posterPath ||
        /^(?:Movie|TV show) #\d+$/.test(existing.name)
      if (!needsMetadata) {
        hydratedOnlineRef.current.add(id)
        continue
      }
      hydratingOnlineRef.current.add(id)
      targets.push(id)
    }
    if (!targets.length) return
    const generation = hydrationGenerationRef.current
    let cursor = 0
    let changed = false
    const worker = async () => {
      while (hydrationGenerationRef.current === generation && cursor < targets.length) {
        const id = targets[cursor++]!
        const before = getTitle(id)
        const next = await loadOnlineTitle(id).catch(() => null)
        hydratingOnlineRef.current.delete(id)
        if (next) hydratedOnlineRef.current.add(id)
        if (hydrationGenerationRef.current === generation && next && before !== next) {
          changed = true
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker)).then(() => {
      if (hydrationGenerationRef.current === generation && changed) {
        setOnlineCatalogRevision((revision) => revision + 1)
      }
    })
  }, [online])

  const progressOnlineIdsKey = Object.keys(progress).filter((id) => parseOnlineId(id)).join(',')
  const homeHydrationKey = useMemo(() => {
    const activeIds = [
      ...(progressOnlineIdsKey ? progressOnlineIdsKey.split(',') : []),
      ...watchlist.slice(0, 20),
    ].filter((id) => parseOnlineId(id))
    return [...new Set(activeIds)].join(',')
  }, [progressOnlineIdsKey, watchlist])

  useEffect(() => {
    if (!online || !homeHydrationKey) return
    const timer = setTimeout(() => {
      hydrateOnlineTitles(homeHydrationKey.split(','))
    }, 400)
    return () => clearTimeout(timer)
  }, [online, homeHydrationKey, hydrateOnlineTitles])

  const libraryCatalog = useMemo(() => {
    void onlineCatalogRevision
    const seen = new Set<string>()
    const merged: Title[] = []
    const add = (title: Title | undefined) => {
      if (!title) return
      const key = mediaKey(title)
      if (seen.has(key)) return
      seen.add(key)
      merged.push(title)
    }
    for (const title of libraryTitles) add(title)
    for (const id of watchlist) add(getTitle(id))
    for (const entry of customCollections) {
      for (const id of entry.titleIds) add(getTitle(id))
    }
    return merged
  }, [libraryTitles, watchlist, customCollections, onlineCatalogRevision])

  const savedTitlesSignatureRef = useRef('')
  useEffect(() => {
    // Pebbly already persists synced watchlist/collection metadata in KEYS.pebblyWatchlist.
    const ids = new Set([
      ...deviceWatchlist,
      ...deviceCollections.flatMap((entry) => entry.titleIds),
      ...Object.keys(progress),
      ...(pebbly.token ? [] : watchlist),
      ...(pebbly.token ? [] : customCollections.flatMap((entry) => entry.titleIds)),
    ])
    const signature = `${ids.size}:${onlineCatalogRevision}:${pebbly.token ? 'p' : 'd'}`
    if (savedTitlesSignatureRef.current === signature) return
    const timer = setTimeout(() => {
      savedTitlesSignatureRef.current = signature
      const savedById = new Map(cachedSavedTitles.map((title) => [title.id, title]))
      for (const id of ids) {
        const title = getTitle(id)
        if (title?.source === 'online') savedById.set(id, title)
      }
      writeJson(KEYS.savedTitles, [...savedById.values()].filter((title) => ids.has(title.id)))
    }, 1200)
    return () => clearTimeout(timer)
  }, [cachedSavedTitles, deviceWatchlist, deviceCollections, progress, pebbly.token, watchlist, customCollections, onlineCatalogRevision])

  const disconnectPebbly = useCallback(() => {
    const next = { ...pebblyRef.current, token: '', lastSyncAt: null }
    pebblyGeneration.current += 1
    pebblyRef.current = next
    pebblySync.current = null
    setWatchlist((current) => [...new Set([...watchlist, ...current])])
    setWatchStatuses((current) => ({ ...current, ...watchStatuses }))
    setCustomCollections((current) => {
      const merged = new Map(current.map((entry) => [entry.id, entry]))
      for (const { readonly: _, ...entry } of customCollections) merged.set(entry.id, entry)
      return [...merged.values()]
    })
    setPebbly(next)
    storePebblyWatchlist(emptyPebblyWatchlist)
    setPebblyPhase('off')
    setPebblyError('')
  }, [watchlist, watchStatuses, customCollections, storePebblyWatchlist])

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
    const collection = customCollections.find((entry) => entry.id === id)
    if (!collection || collection.readonly) return
    const titleIds = [...collection.titleIds]
    const from = titleIds.indexOf(titleId)
    const to = from + direction
    if (from < 0 || to < 0 || to >= titleIds.length) return
    const target = titleIds[to]!
    titleIds[to] = titleId
    titleIds[from] = target
    const items = titleIds.map(pebblyIdentity).filter((item) => item != null)
    if (pushCollectionChanges([{ op: 'reorder', id, items }])) return
    setCustomCollections((current) => current.map((entry) => entry.id === id ? { ...entry, titleIds } : entry))
  }, [customCollections, pushCollectionChanges])

  setMetadataPreferences(preferences.metadataLanguage, preferences.metadataRegion)
  setPosterSize(preferences.posterSize)

  const value = useMemo<AppState>(() => ({
    preferences,
    online,
    progress,
    watchlist,
    watchStatuses,
    moods,
    pebbly,
    pebblyPhase,
    pebblyError,
    collectionsSynced,
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    matches,
    libraryRoots,
    localTitles,
    libraryTitles,
    libraryCatalog,
    onlineCatalogRevision,
    localCatalogRevision,
    hydrateOnlineTitles,
    serverSession,
    serverHome,
    serverTitles,
    serverTmdbCollections,
    requestServerCollections,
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
    moodFor,
    setMood,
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
    removeLibraryFolder,
    deleteLibraryFile,
    setLibraryFolderKind,
    applyLocalMatch,
    applyFolderSeriesMatch,
    clearLocalMatch,
  }), [
    preferences,
    online,
    progress,
    watchlist,
    watchStatuses,
    moods,
    pebbly,
    pebblyPhase,
    pebblyError,
    collectionsSynced,
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    matches,
    libraryRoots,
    localTitles,
    libraryTitles,
    libraryCatalog,
    onlineCatalogRevision,
    localCatalogRevision,
    hydrateOnlineTitles,
    serverSession,
    serverHome,
    serverTitles,
    serverTmdbCollections,
    requestServerCollections,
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
    moodFor,
    setMood,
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
