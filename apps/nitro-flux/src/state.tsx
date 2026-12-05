import { Appearance } from 'nitro-ui-renderer'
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
} from './data/catalog'
import { createScannedTitles, pickLibraryFolder, refreshLibraryFolder, type LibraryRoot } from './local-library'
import { readJson, writeJson } from './storage'
import {
  loadServerHome,
  loadServerTitles,
  loadServerWatchlist,
  setServerWatchlist,
  type ServerHome,
} from './server/catalog'
import { onlineId, parseOnlineId, loadOnlineTitle, setMetadataPreferences } from './online'
import { setPosterSize } from './remote-image'
import { familyAllows, type FamilyLevel } from './family'
import { parseTitleKey, titleKey } from '@flux/sync-client/keys'
import type { ProgressValue } from '@flux/sync-client/protocol'
import { syncRuntime } from './sync'
import { getServerSession } from './server/session'
import {
  authenticateServer,
  connectServerSession,
  disconnectServerSession,
  ServerUnauthorizedError,
  type ServerAuth,
  type ServerSession,
} from './server/transport'

export type ThemePreference = 'system' | 'light' | 'dark'
export type WatchingMode = 'local' | 'hybrid' | 'online'
export type LibrarySource = 'all' | 'device' | 'server' | 'online'

export type Preferences = {
  theme: ThemePreference
  mode: WatchingMode
  source: LibrarySource
  autoNext: boolean
  autoSkip: boolean
  autoSubtitles: boolean
  backgroundPlay: boolean
  onlineAutoplay: boolean
  onlineEpisodeSelector: boolean
  seekSeconds: number
  playbackRate: number
  audioLanguage: string
  subtitleLanguage: string
  downloadQuality: '1080p' | '720p' | '4K'
  downloadsOnWifiOnly: boolean

  familyLevel: FamilyLevel
  familyBlockUnrated: boolean
  familyRegion: string
  familyPin: string
  metadataLanguage: string
  metadataRegion: string
  posterSize: 'w342' | 'w500' | 'w780' | 'original'
  markersEnabled: boolean
  metadataEnabled: boolean
  artworkFetching: boolean
  skipIntro: boolean
  syncEnabled: boolean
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

type AppState = {
  preferences: Preferences
  progress: Record<string, Progress>
  watchlist: string[]
  hidden: string[]
  hiddenSnapshots: Record<string, HiddenSnapshot>
  recentSearches: string[]
  customCollections: CustomCollection[]
  libraryRoots: LibraryRoot[]
  localTitles: Title[]
  libraryTitles: Title[]
  onlineCatalogRevision: number
  serverSession: ServerSession | null
  serverHome: ServerHome | null
  serverTitles: Title[]
  serverStatus: 'disconnected' | 'loading' | 'connected' | 'error'
  serverError: string
  connectServer: (address: string, auth: ServerAuth) => Promise<void>
  disconnectServer: () => Promise<void>
  refreshServer: () => Promise<void>
  setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void
  toggleWatchlist: (id: string) => void
  isWatchlisted: (id: string) => boolean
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
  addLibraryFolder: (replaceUri?: string) => Promise<boolean>
  refreshLibrary: (uri?: string) => Promise<{ scanned: number; videos: number; unavailable: string[]; missing: number }>
  removeLibraryFolder: (uri: string) => void
}

const defaultPreferences: Preferences = {
  theme: 'system',
  mode: 'hybrid',
  source: 'all',
  autoNext: true,
  autoSkip: true,
  autoSubtitles: true,
  backgroundPlay: false,
  onlineAutoplay: true,
  onlineEpisodeSelector: true,
  seekSeconds: 10,
  playbackRate: 1,
  audioLanguage: 'File default',
  subtitleLanguage: 'English',
  downloadQuality: '1080p',
  downloadsOnWifiOnly: true,
  familyLevel: 'off',
  familyBlockUnrated: true,
  familyRegion: 'US',
  familyPin: '',
  metadataLanguage: 'en-US',
  metadataRegion: 'US',
  posterSize: 'w780',
  markersEnabled: true,
  metadataEnabled: true,
  artworkFetching: true,
  skipIntro: true,
  syncEnabled: false,
  serverUrl: '',
  connected: false,
  onboardingCompleted: false,
}

const KEYS = {
  preferences: 'flux.preferences.v1',
  progress: 'flux.progress.v1',
  watchlist: 'flux.watchlist.v1',
  hidden: 'flux.hidden.v1',
  hiddenSnapshots: 'flux.hidden.snapshots.v1',
  searches: 'flux.searches.v1',
  collections: 'flux.collections.v1',
  library: 'flux.library.v1',
} as const

const AppContext = createContext<AppState | null>(null)

function syncTitleKey(id: string, progress?: Progress) {
  const title = getTitle(id)
  const online = parseOnlineId(id)
  const tmdbId = title?.tmdbId || online?.tmdbId
  const series = title?.kind === 'series' || online?.kind === 'tv'
  if (series && progress?.season != null && progress?.episode != null) {
    return titleKey({ kind: 'episode', seriesTmdbId: tmdbId, seriesName: title?.name, season: progress.season, episode: progress.episode })
  }
  if (!title && !online) return null
  return titleKey({ kind: series ? 'series' : 'movie', tmdbId, name: title?.name, year: title?.year })
}

function syncProgress(progress: Progress): ProgressValue {
  return {
    position: progress.position,
    duration: progress.duration > 0 ? progress.duration : null,
    played: progress.duration > 0 && progress.position / progress.duration >= 0.95,
  }
}

function normalizePreferences(saved: Partial<Preferences>): Preferences {
  const level = saved.familyLevel as string | undefined
  const familyLevel: FamilyLevel = level === 'kids'
    ? 'older'
    : level === 'teens'
      ? 'teen'
      : level === 'little' || level === 'older' || level === 'teen' || level === 'off'
        ? level
        : 'off'
  return {
    ...defaultPreferences,
    ...saved,
    // Older Beta builds used two levels; map them onto the reference app's four.
    familyLevel,
  }
}

export function AppProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<Preferences>(() =>
    normalizePreferences(readJson<Partial<Preferences>>(KEYS.preferences, {})),
  )
  const [progress, setProgressState] = useState<Record<string, Progress>>(() =>
    readJson<Record<string, Progress>>(KEYS.progress, {}),
  )
  const [watchlist, setWatchlist] = useState<string[]>(() => readJson(KEYS.watchlist, []))
  const [hidden, setHidden] = useState<string[]>(() => readJson(KEYS.hidden, []))
  const [hiddenSnapshots, setHiddenSnapshots] = useState<Record<string, HiddenSnapshot>>(() => readJson(KEYS.hiddenSnapshots, {}))
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readJson(KEYS.searches, []))
  const [customCollections, setCustomCollections] = useState<CustomCollection[]>(() => readJson(KEYS.collections, []))
  const [libraryRoots, setLibraryRoots] = useState<LibraryRoot[]>(() => readJson(KEYS.library, []))
  const [serverSession, setServerSessionState] = useState<ServerSession | null>(() => getServerSession())
  const [serverHome, setServerHome] = useState<ServerHome | null>(null)
  const [serverTitles, setServerTitlesState] = useState<Title[]>([])
  const [serverStatus, setServerStatus] = useState<'disconnected' | 'loading' | 'connected' | 'error'>(
    () => (getServerSession() ? 'loading' : 'disconnected'),
  )
  const [serverError, setServerError] = useState('')

  useEffect(() => { writeJson(KEYS.preferences, preferences) }, [preferences])
  useEffect(() => { writeJson(KEYS.progress, progress) }, [progress])
  useEffect(() => { writeJson(KEYS.watchlist, watchlist) }, [watchlist])
  useEffect(() => { writeJson(KEYS.hidden, hidden) }, [hidden])
  useEffect(() => { writeJson(KEYS.hiddenSnapshots, hiddenSnapshots) }, [hiddenSnapshots])
  useEffect(() => { writeJson(KEYS.searches, recentSearches) }, [recentSearches])
  useEffect(() => { writeJson(KEYS.collections, customCollections) }, [customCollections])
  useEffect(() => { writeJson(KEYS.library, libraryRoots) }, [libraryRoots])

  const setPreference = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    if (key === 'theme') {
      const theme = value as ThemePreference
      writeJson(KEYS.preferences, { ...readJson(KEYS.preferences, defaultPreferences), theme })
      Appearance.setColorScheme(theme === 'system' ? 'auto' : theme)
    }
    setPreferences((current) => ({ ...current, [key]: value }))
  }, [])

  const applyServer = useCallback(async (session: ServerSession) => {
    setServerStatus('loading')
    setServerError('')
    try {
      const [home, titles, watchItems] = await Promise.all([
        loadServerHome(session),
        loadServerTitles(session),
        loadServerWatchlist(session),
      ])
      const all: Title[] = []
      const seen = new Set<string>()
      for (const title of [
        ...titles,
        ...home.rows.flatMap((row) => row.items),
        ...(home.featured ? [home.featured] : []),
        ...watchItems,
      ]) {
        if (seen.has(title.id)) continue
        seen.add(title.id)
        all.push(title)
      }
      setServerHome(home)
      setServerTitlesState(all)
      if (watchItems.length) {
        setWatchlist((current) => {
          const next = [...current]
          for (const title of watchItems) if (!next.includes(title.id)) next.unshift(title.id)
          return next
        })
      }
      const seeded: Record<string, Progress> = {}
      for (const title of all) {
        if (!title.serverWatch || title.serverWatch.duration <= 0) continue
        seeded[title.id] = {
          position: title.serverWatch.position,
          duration: title.serverWatch.duration,
        }
      }
      setProgressState((current) => ({ ...seeded, ...current }))
      setServerStatus('connected')
    } catch (error) {
      if (error instanceof ServerUnauthorizedError) {
        await disconnectServerSession()
        setServerSessionState(null)
        setServerHome(null)
        setServerTitlesState([])
        setServerStatus('disconnected')
        setServerError('The server session expired. Sign in again to browse its library.')
        setPreferences((current) => ({ ...current, connected: false }))
        return
      }
      setServerStatus('error')
      setServerError(error instanceof Error ? error.message : 'Could not load the server library.')
    }
  }, [])

  useEffect(() => {
    const session = getServerSession()
    if (!session) {
      setPreferences((current) => current.connected ? { ...current, connected: false } : current)
      return
    }
    setPreferences((current) => ({ ...current, connected: true, serverUrl: session.address }))
    void applyServer(session)
    // Restore the paired server once when the app starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connectServer = useCallback(async (address: string, auth: ServerAuth) => {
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
    await disconnectServerSession()
    setServerSessionState(null)
    setServerHome(null)
    setServerTitlesState([])
    setServerStatus('disconnected')
    setServerError('')
    setPreferences((current) => ({ ...current, connected: false }))
  }, [])

  const toggleWatchlist = useCallback((id: string) => {
    const next = !watchlist.includes(id)
    setWatchlist((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [id, ...current])
    syncRuntime.record('watchlist', syncTitleKey(id), next ? true : null)
    const title = getTitle(id)
    if (next && title?.source === 'server' && title.server && serverSession) {
      void setServerWatchlist(serverSession, title.server.itemId, true).catch(() => {})
    } else if (!next && title?.source === 'server' && title.server && serverSession) {
      void setServerWatchlist(serverSession, title.server.itemId, false).catch(() => {})
    }
  }, [watchlist, serverSession])

  const isWatchlisted = useCallback((id: string) => watchlist.includes(id), [watchlist])

  const setProgress = useCallback((id: string, next: Progress) => {
    setProgressState((current) => ({ ...current, [id]: next }))
    syncRuntime.record('progress', syncTitleKey(id, next), syncProgress(next))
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

  const localTitles = useMemo(() => createScannedTitles(libraryRoots), [libraryRoots])
  useMemo(() => setScannedTitles(localTitles), [localTitles])
  useMemo(() => setCatalogServerTitles(serverTitles), [serverTitles])

  const libraryTitles = useMemo(() => {
    if (preferences.mode === 'online' || preferences.source === 'online') return []
    return [
      ...(preferences.source === 'server' ? [] : localTitles),
      ...(preferences.source === 'device' ? [] : serverTitles),
    ]
  }, [localTitles, serverTitles, preferences.mode, preferences.source])

  const syncLibrary = useRef({ libraryTitles, progress, watchlist })
  syncLibrary.current = { libraryTitles, progress, watchlist }
  const syncedProgressTimes = useRef(new Map<string, number>())
  useEffect(() => syncRuntime.attach({
    seed(engine) {
      const library = syncLibrary.current
      for (const id of library.watchlist) {
        const key = syncTitleKey(id)
        if (key) engine.record('watchlist', key, true, 1)
      }
      for (const [id, entry] of Object.entries(library.progress)) {
        const key = syncTitleKey(id, entry)
        if (key) engine.record('progress', key, syncProgress(entry), 1)
      }
    },
    apply(records) {
      for (const record of records) {
        if (record.kind !== 'watchlist' && record.kind !== 'progress') continue
        const key = parseTitleKey(record.key)
        if (!key) continue
        const baseKey = key.season === undefined ? record.key : record.key.slice(0, record.key.lastIndexOf(':'))
        const id = syncLibrary.current.libraryTitles.find((title) => syncTitleKey(title.id) === baseKey)?.id ??
          (key.source === 'tmdb' ? onlineId(key.media, Number(key.id)) : undefined)
        if (!id || (key.source === 'tmdb' && !parseOnlineId(onlineId(key.media, Number(key.id))))) continue
        if (record.kind === 'watchlist') {
          setWatchlist((current) => record.deleted
            ? current.filter((entry) => syncTitleKey(entry) !== baseKey)
            : record.value === true && !current.some((entry) => syncTitleKey(entry) === baseKey)
              ? [id, ...current] : current)
          continue
        }
        const previous = syncedProgressTimes.current.get(id) ?? 0
        const value = record.value as Partial<ProgressValue> | null
        if (record.updatedAt < previous || (!record.deleted && typeof value?.position !== 'number')) continue
        syncedProgressTimes.current.set(id, record.updatedAt)
        setProgressState((current) => {
          const old = current[id]
          if (record.deleted) {
            if (!old || old.season !== key.season || old.episode !== key.episode) return current
            const next = { ...current }
            delete next[id]
            return next
          }
          const duration = typeof value?.duration === 'number' ? value.duration : 0
          return { ...current, [id]: {
            position: value?.played && duration > 0 ? duration : value?.position ?? 0,
            duration,
            season: key.season,
            episode: key.episode,
          } }
        })
      }
    },
  }), [])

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

  const addLibraryFolder = useCallback(async (replaceUri?: string) => {
    const root = await pickLibraryFolder()
    if (!root) return false
    setLibraryRoots((current) => [...current.filter((entry) => entry.uri !== root.uri && entry.uri !== replaceUri), root])
    return true
  }, [])

  const refreshLibrary = useCallback(async (uri?: string) => {
    const targets = uri ? libraryRoots.filter((entry) => entry.uri === uri) : libraryRoots
    const refreshed = await Promise.all(targets.map((entry) => refreshLibraryFolder(entry.uri)))
    const byUri = new Map(refreshed.filter((entry): entry is LibraryRoot => Boolean(entry)).map((entry) => [entry.uri, entry]))
    setLibraryRoots((current) => current.map((entry) => byUri.get(entry.uri) ?? entry))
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
  }, [libraryRoots])

  const removeLibraryFolder = useCallback((uri: string) => {
    setLibraryRoots((current) => current.filter((entry) => entry.uri !== uri))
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
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    libraryRoots,
    localTitles,
    libraryTitles,
    onlineCatalogRevision,
    serverSession,
    serverHome,
    serverTitles,
    serverStatus,
    serverError,
    connectServer,
    disconnectServer,
    refreshServer,
    setPreference,
    toggleWatchlist,
    isWatchlisted,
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
  }), [
    preferences,
    progress,
    watchlist,
    hidden,
    hiddenSnapshots,
    recentSearches,
    customCollections,
    libraryRoots,
    localTitles,
    libraryTitles,
    onlineCatalogRevision,
    serverSession,
    serverHome,
    serverTitles,
    serverStatus,
    serverError,
    connectServer,
    disconnectServer,
    refreshServer,
    setPreference,
    toggleWatchlist,
    isWatchlisted,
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
  ])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp must be used inside AppProvider')
  return value
}
