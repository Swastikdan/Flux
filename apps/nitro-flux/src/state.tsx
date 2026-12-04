import { Appearance } from 'nitro-ui-renderer'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react'
import { initialDownloads, initialProgress, initialWatchlist, setScannedTitles, type Title } from './data/catalog'
import { createScannedTitles, pickLibraryFolder, refreshLibraryFolder, type LibraryRoot } from './local-library'
import { readJson, writeJson } from './storage'

export type ThemePreference = 'system' | 'light' | 'dark'
export type WatchingMode = 'local' | 'hybrid' | 'online'
export type LibrarySource = 'all' | 'device' | 'server' | 'online'
export type FamilyLevel = 'off' | 'kids' | 'teens'

export type Preferences = {
  theme: ThemePreference
  mode: WatchingMode
  source: LibrarySource
  autoNext: boolean
  autoSkip: boolean
  autoSubtitles: boolean
  backgroundPlay: boolean
  onlineAutoplay: boolean
  seekSeconds: number
  audioLanguage: string
  subtitleLanguage: string
  downloadQuality: '1080p' | '720p' | '4K'
  downloadsOnWifiOnly: boolean
  familyLevel: FamilyLevel
  familyPin: string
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

type AppState = {
  preferences: Preferences
  progress: Record<string, Progress>
  watchlist: string[]
  downloads: string[]
  hidden: string[]
  recentSearches: string[]
  customCollections: CustomCollection[]
  libraryRoots: LibraryRoot[]
  localTitles: Title[]
  setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void
  toggleWatchlist: (id: string) => void
  isWatchlisted: (id: string) => boolean
  setProgress: (id: string, progress: Progress) => void
  progressFor: (id: string) => Progress | undefined
  toggleDownload: (id: string) => void
  isDownloaded: (id: string) => boolean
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
  addLibraryFolder: () => Promise<void>
  refreshLibrary: (uri?: string) => Promise<void>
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
  seekSeconds: 10,
  audioLanguage: 'File default',
  subtitleLanguage: 'English',
  downloadQuality: '1080p',
  downloadsOnWifiOnly: true,
  familyLevel: 'off',
  familyPin: '',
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
  downloads: 'flux.downloads.v1',
  hidden: 'flux.hidden.v1',
  searches: 'flux.searches.v1',
  collections: 'flux.collections.v1',
  library: 'flux.library.v1',
} as const

const AppContext = createContext<AppState | null>(null)

export function AppProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    ...defaultPreferences,
    ...readJson<Partial<Preferences>>(KEYS.preferences, {}),
  }))
  const [progress, setProgressState] = useState<Record<string, Progress>>(() =>
    readJson<Record<string, Progress>>(KEYS.progress, { ...initialProgress }),
  )
  const [watchlist, setWatchlist] = useState<string[]>(() => readJson(KEYS.watchlist, initialWatchlist))
  const [downloads, setDownloads] = useState<string[]>(() => readJson(KEYS.downloads, initialDownloads))
  const [hidden, setHidden] = useState<string[]>(() => readJson(KEYS.hidden, []))
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readJson(KEYS.searches, ['Severance', 'Dune']))
  const [customCollections, setCustomCollections] = useState<CustomCollection[]>(() => readJson(KEYS.collections, []))
  const [libraryRoots, setLibraryRoots] = useState<LibraryRoot[]>(() => readJson(KEYS.library, []))

  useEffect(() => {
    Appearance.setColorScheme(preferences.theme === 'system' ? 'auto' : preferences.theme)
  }, [preferences.theme])

  useEffect(() => { writeJson(KEYS.preferences, preferences) }, [preferences])
  useEffect(() => { writeJson(KEYS.progress, progress) }, [progress])
  useEffect(() => { writeJson(KEYS.watchlist, watchlist) }, [watchlist])
  useEffect(() => { writeJson(KEYS.downloads, downloads) }, [downloads])
  useEffect(() => { writeJson(KEYS.hidden, hidden) }, [hidden])
  useEffect(() => { writeJson(KEYS.searches, recentSearches) }, [recentSearches])
  useEffect(() => { writeJson(KEYS.collections, customCollections) }, [customCollections])
  useEffect(() => { writeJson(KEYS.library, libraryRoots) }, [libraryRoots])

  const setPreference = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }))
  }, [])

  const toggleWatchlist = useCallback((id: string) => {
    setWatchlist((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [id, ...current])
  }, [])

  const isWatchlisted = useCallback((id: string) => watchlist.includes(id), [watchlist])

  const setProgress = useCallback((id: string, next: Progress) => {
    setProgressState((current) => ({ ...current, [id]: next }))
  }, [])

  const progressFor = useCallback((id: string) => progress[id], [progress])

  const toggleDownload = useCallback((id: string) => {
    setDownloads((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [id, ...current])
  }, [])

  const isDownloaded = useCallback((id: string) => downloads.includes(id), [downloads])

  const toggleHidden = useCallback((id: string) => {
    setHidden((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [id, ...current])
  }, [])

  const isHidden = useCallback((id: string) => hidden.includes(id), [hidden])

  const rememberSearch = useCallback((query: string) => {
    const trimmed = query.trim()
    if (!trimmed) return
    setRecentSearches((current) => [trimmed, ...current.filter((entry) => entry !== trimmed)].slice(0, 8))
  }, [])

  const isFamilyAllowed = useCallback((title: Title) => {
    if (preferences.familyLevel === 'off') return true
    if (preferences.familyLevel === 'kids') return title.certification === 'G' || title.certification === 'PG' || title.certification === 'TV-PG' || title.certification === 'TV-Y'
    return title.certification !== 'R' && title.certification !== 'TV-MA'
  }, [preferences.familyLevel])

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
  useEffect(() => { setScannedTitles(localTitles) }, [localTitles])

  const addLibraryFolder = useCallback(async () => {
    const root = await pickLibraryFolder()
    if (!root) return
    setLibraryRoots((current) => [...current.filter((entry) => entry.uri !== root.uri), root])
  }, [])

  const refreshLibrary = useCallback(async (uri?: string) => {
    const targets = uri ? libraryRoots.filter((entry) => entry.uri === uri) : libraryRoots
    const refreshed = await Promise.all(targets.map((entry) => refreshLibraryFolder(entry.uri)))
    const byUri = new Map(refreshed.filter((entry): entry is LibraryRoot => Boolean(entry)).map((entry) => [entry.uri, entry]))
    setLibraryRoots((current) => current.map((entry) => byUri.get(entry.uri) ?? entry))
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

  const value = useMemo<AppState>(() => ({
    preferences,
    progress,
    watchlist,
    downloads,
    hidden,
    recentSearches,
    customCollections,
    libraryRoots,
    localTitles,
    setPreference,
    toggleWatchlist,
    isWatchlisted,
    setProgress,
    progressFor,
    toggleDownload,
    isDownloaded,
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
    downloads,
    hidden,
    recentSearches,
    customCollections,
    libraryRoots,
    localTitles,
    setPreference,
    toggleWatchlist,
    isWatchlisted,
    setProgress,
    progressFor,
    toggleDownload,
    isDownloaded,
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
