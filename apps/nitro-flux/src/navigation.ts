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
  | 'licenses'
  | 'about'

export type BrowseKey = 'movies' | 'shows' | 'trending' | 'new' | 'continue' | 'next'

export type RootStackParamList = {
  Onboarding: undefined
  Tabs: undefined
  Title: { id: string }
  Player: { id: string; season?: number; episode?: number }
  Watchlist: undefined
  Collections: undefined
  Collection: { id: string }
  Calendar: undefined
  Storage: undefined
  Remote: undefined
  Browse: { key: BrowseKey }
  SettingsPage: { page: SettingsPage }
}
