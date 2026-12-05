export type SettingsPage =
  | 'watching-mode'
  | 'appearance'
  | 'playback'
  | 'family'
  | 'hidden'
  | 'folders'
  | 'metadata'
  | 'sync'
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
  Player: { id: string; season?: number; episode?: number }
  RemotePlayer: { id: string; season?: number; episode?: number }
  Watchlist: undefined
  Collections: undefined
  Collection: { id: string }
  CustomCollection: { id?: string; create?: boolean; add?: string }
  Calendar: undefined
  Storage: undefined
  LibraryRecovery: undefined
  ServerConnect: undefined
  Browse: { key: BrowseKey }
  OnlineList: { key: string }
  SettingsPage: { page: SettingsPage }
}
