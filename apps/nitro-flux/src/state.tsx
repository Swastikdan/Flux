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
import { initialDownloads, initialProgress, initialWatchlist, type Title } from './data/catalog'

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

type AppState = {
  preferences: Preferences
  progress: Record<string, Progress>
  watchlist: string[]
  downloads: string[]
  hidden: string[]
  recentSearches: string[]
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
  serverUrl: 'https://demo.flux.local',
  connected: true,
  onboardingCompleted: false,
}

const AppContext = createContext<AppState | null>(null)

export function AppProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences)
  const [progress, setProgressState] = useState<Record<string, Progress>>(() => ({ ...initialProgress }))
  const [watchlist, setWatchlist] = useState<string[]>(initialWatchlist)
  const [downloads, setDownloads] = useState<string[]>(initialDownloads)
  const [hidden, setHidden] = useState<string[]>([])
  const [recentSearches, setRecentSearches] = useState<string[]>(['Severance', 'Dune'])

  useEffect(() => {
    Appearance.setColorScheme(preferences.theme === 'system' ? 'auto' : preferences.theme)
  }, [preferences.theme])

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

  const value = useMemo<AppState>(() => ({
    preferences,
    progress,
    watchlist,
    downloads,
    hidden,
    recentSearches,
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
  }), [
    preferences,
    progress,
    watchlist,
    downloads,
    hidden,
    recentSearches,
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
  ])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp must be used inside AppProvider')
  return value
}
