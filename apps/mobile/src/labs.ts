import { useSyncExternalStore } from 'react'

export const labNames = {
  spoilers: 'Spoiler protection',
  artwork: 'Artwork customization',
  home: 'Customize Home',
  handoff: 'Cross-device playback handoff',
  releases: 'New on your watchlist',
  follow: 'Follow actors and directors',
  collections: 'Smart collections',
  recommend: 'What should I watch?',
  downloads: 'Smart downloads',
}
export type Lab = keyof typeof labNames

export const sections = {
  resume: 'Continue Watching',
  local: 'Local Movies & Shows',
  next: 'Next Up',
  watchlist: 'Watchlist',
  updates: 'Watchlist & following updates',
  suggestions: 'Picks & smart collections',
  discover: 'Discover',
  server: 'Server shelves',
}
export type Section = keyof typeof sections
export const defaultOrder = Object.keys(sections) as Section[]
type Preferences = {
  artwork?: Record<string, { posterPath?: string; backdropPath?: string }>
  enabled: Partial<Record<Lab, boolean>>
  order: Section[]
  hidden: Section[]
  people: { id: number; name: string }[]
}
const defaults: Preferences = { enabled: {}, order: defaultOrder, hidden: [], people: [] }
let current = defaults
const subscribers = new Set<() => void>()
function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function updateLabs(changes: Partial<Preferences>) {
  current = { ...current, ...changes }
  for (const listener of subscribers) listener()
}
export function labEnabled(key: Lab) {
  return current.enabled[key] === true
}
export function useLabEnabled(key: Lab) {
  return useSyncExternalStore(subscribe, () => labEnabled(key))
}
export function useLabs() {
  return useSyncExternalStore(subscribe, () => current)
}

export function availableSections({ enabled, order }: Preferences) {
  return order.filter((key) => {
    if (key === 'updates') return enabled.releases || enabled.follow
    if (key === 'suggestions') return enabled.collections || enabled.recommend
    return true
  })
}

export function homeSections(labs: Preferences) {
  const custom = labs.enabled.home
  const available = availableSections(custom ? labs : { ...labs, order: defaultOrder })
  return custom ? available.filter((key) => !labs.hidden.includes(key)) : available
}

export function moveSection(order: Section[], index: number, by: number, available = order) {
  const next = [...order]
  const from = order.indexOf(available[index])
  const to = order.indexOf(available[index + by])
  if (from < 0 || to < 0) return next
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
