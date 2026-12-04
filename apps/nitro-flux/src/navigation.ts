export type SettingsPage =
  | 'watching-mode'
  | 'appearance'
  | 'playback'
  | 'server'
  | 'family'
  | 'hidden'
  | 'folders'
  | 'metadata'
  | 'updates'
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
  Remote: undefined
  LibraryRecovery: undefined
  ServerConnect: undefined
  Browse: { key: BrowseKey }
  OnlineList: { key: string }
  SettingsPage: { page: SettingsPage }
}
