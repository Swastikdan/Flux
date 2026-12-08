import type { OnlineDownloadRef } from '@/online-downloads'

export type SettingsPage =
  | 'watching-mode'
  | 'playback'
  | 'family'
  | 'hidden'
  | 'folders'
  | 'metadata'
  | 'pebbly'
  | 'report'
  | 'scan'
  | 'licenses'
  | 'about'

export type BrowseKey =
  | 'movies'
  | 'shows'
  | 'trending'
  | 'popular'
  | 'top-rated'
  | 'airing'
  | 'new'
  | 'continue'
  | 'next'

export type OnlineDownloadRouteParams = OnlineDownloadRef & {
  episodes?: Array<{ season: number; episode: number; name: string }>
}

export type RootStackParamList = {
  Onboarding: undefined
  Tabs: undefined
  Title: { id: string }
  Player: { id: string; season?: number; episode?: number; offline?: { uri: string; name: string } }
  Downloads: undefined
  OnlineDownload: OnlineDownloadRouteParams
  RemotePlayer: { id: string; progressId?: string; season?: number; episode?: number }
  Watchlist: undefined
  Collections: undefined
  Collection: { id: string }
  CustomCollection: { id?: string; create?: boolean; add?: string }
  Calendar: undefined
  Storage: undefined
  LibraryRecovery: undefined
  IdentifyTitle: { id: string }
  ServerConnect: undefined
  Browse: { key: BrowseKey }
  OnlineList: { key: string }
  SettingsPage: { page: SettingsPage; returnOnSync?: boolean }
}
