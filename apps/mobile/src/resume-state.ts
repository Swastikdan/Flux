export const OTA_RELOADING_KEY = 'flux.ota.reloading.v1'
export const RESUME_TAB_KEY = 'flux.resume.tab.v1'
export const RESUME_ROUTE_KEY = 'flux.resume.route.v1'

export type ResumeTab = 'home' | 'libraries' | 'search' | 'settings'

export type ResumeRoute =
  | { name: 'SettingsPage'; params: { page: string; returnOnSync?: boolean } }
  | { name: 'Title'; params: { id: string } }

const VALID_TABS = new Set<string>(['home', 'libraries', 'search', 'settings'])
const VALID_SETTINGS_PAGES = new Set<string>([
  'appearance',
  'labs',
  'homeLayout',
  'playback',
  'family',
  'hidden',
  'folders',
  'metadata',
  'pebbly',
  'report',
  'scan',
  'device',
  'licenses',
  'about',
])

export function parseResumeTab(raw: string): ResumeTab | null {
  const value = raw.trim()
  return VALID_TABS.has(value) ? (value as ResumeTab) : null
}

export function parseResumeRoute(raw: string): ResumeRoute | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { name?: unknown; params?: Record<string, unknown> }
    if (!parsed || typeof parsed !== 'object' || !parsed.params || typeof parsed.params !== 'object') {
      return null
    }
    if (
      parsed.name === 'SettingsPage' &&
      typeof parsed.params.page === 'string' &&
      VALID_SETTINGS_PAGES.has(parsed.params.page)
    ) {
      return {
        name: 'SettingsPage',
        params: {
          page: parsed.params.page,
          ...(typeof parsed.params.returnOnSync === 'boolean'
            ? { returnOnSync: parsed.params.returnOnSync }
            : {}),
        },
      }
    }
    if (parsed.name === 'Title' && typeof parsed.params.id === 'string' && parsed.params.id) {
      return { name: 'Title', params: { id: parsed.params.id } }
    }
    return null
  } catch {
    return null
  }
}
