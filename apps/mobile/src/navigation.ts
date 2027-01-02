export type SettingsPage =
  | 'general'
  | 'appearance'
  | 'labs'
  | 'homeLayout'
  | 'playback'
  | 'family'
  | 'hidden'
  | 'folders'
  | 'metadata'
  | 'pebbly'
  | 'report'
  | 'scan'
  | 'device'
  | 'licenses'
  | 'about'
  | 'storage'
  | 'recovery'
  | 'server'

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
  Player: {
    id: string
    season?: number
    episode?: number
    offline?: { uri: string; name: string }
    direct?: { url: string; name?: string }
  }
  Downloads: undefined
  Collections: undefined
  Collection: { id: string }
  CustomCollection: { id?: string; create?: boolean; add?: string }
  Calendar: undefined
  Storage: undefined
  LibraryRecovery: undefined
  IdentifyTitle: { id: string }
  ServerConnect: undefined
  Browse: { key: BrowseKey }
  SettingsPage: { page: SettingsPage; returnOnSync?: boolean }
}
