export type SettingsPage =
  | 'watching-mode'
  | 'playback'
  | 'family'
  | 'hidden'
  | 'folders'
  | 'metadata'
  | 'pebbly'
  | 'downloads'
  | 'download-accounts'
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

export type RootStackParamList = {
  Onboarding: undefined
  Tabs: undefined
  Title: { id: string }
  DownloadTitle: { id: string; season?: number; episode?: number }
  Player: { id: string; season?: number; episode?: number }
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
  SettingsPage: { page: SettingsPage }
}
