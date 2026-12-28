import { useSyncExternalStore } from 'react'

export const labNames = {
  spoilers: 'Spoiler protection',
  artwork: 'Artwork customization',
  home: 'Personalized home screen',
  handoff: 'Cross-device playback handoff',
  releases: 'Release notifications',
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

export function homeSections({ enabled, order, hidden }: Preferences) {
  return enabled.home ? order.filter((key) => !hidden.includes(key)) : defaultOrder
}

export function moveSection(order: Section[], index: number, by: number) {
  const next = [...order]
  if (index < 0 || index >= order.length || index + by < 0 || index + by >= order.length)
    return next
  next.splice(index + by, 0, ...next.splice(index, 1))
  return next
}
