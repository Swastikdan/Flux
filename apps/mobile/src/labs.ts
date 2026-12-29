import { useSyncExternalStore } from 'react'
import { isRecord, readJson, writeJson } from '@/storage'

export const labNames = {
  spoilers: 'Spoiler protection',
  artwork: 'Artwork customization',
  home: 'Customize Home',
  handoff: 'Cross-device playback handoff',
  follow: 'Follow actors and directors',
  downloads: 'Smart downloads',
}
export type Lab = keyof typeof labNames

export const sections = {
  resume: 'Continue Watching',
  local: 'Local Movies & Shows',
  next: 'Next Up',
  watchlist: 'Watchlist',
  updates: 'Following updates',
  discover: 'Discover',
  server: 'Server shelves',
}
export type Section = keyof typeof sections
export const defaultOrder = Object.keys(sections) as Section[]

type PersonFollow = { id: number; name: string }
type ArtworkChoice = { posterPath?: string; backdropPath?: string }
type Preferences = {
  artwork?: Record<string, ArtworkChoice>
  enabled: Partial<Record<Lab, boolean>>
  order: Section[]
  hidden: Section[]
  people: PersonFollow[]
}

const STORAGE_KEY = 'flux.labs.v1'
const validLabs = new Set(Object.keys(labNames))
const validSections = new Set(defaultOrder)

const defaults: Preferences = { enabled: {}, order: defaultOrder, hidden: [], people: [] }

function normalizeOrder(value: unknown): Section[] {
  if (!Array.isArray(value)) return defaultOrder
  const seen = new Set<Section>()
  const next: Section[] = []
  for (const item of value) {
    if (typeof item === 'string' && validSections.has(item as Section) && !seen.has(item as Section)) {
      seen.add(item as Section)
      next.push(item as Section)
    }
  }
  for (const key of defaultOrder) {
    if (!seen.has(key)) next.push(key)
  }
  return next
}

function normalizePreferences(value: unknown): Preferences {
  if (!isRecord(value)) return defaults
  const enabled: Partial<Record<Lab, boolean>> = {}
  if (isRecord(value.enabled)) {
    for (const [key, flag] of Object.entries(value.enabled)) {
      if (validLabs.has(key) && typeof flag === 'boolean') enabled[key as Lab] = flag
    }
  }
  const hidden = Array.isArray(value.hidden)
    ? value.hidden.filter(
        (key): key is Section => typeof key === 'string' && validSections.has(key as Section),
      )
    : []
  const people = Array.isArray(value.people)
    ? value.people.filter(
        (item): item is PersonFollow =>
          isRecord(item) && typeof item.id === 'number' && typeof item.name === 'string',
      )
    : []
  let artwork: Record<string, ArtworkChoice> | undefined
  if (isRecord(value.artwork)) {
    const cleaned: Record<string, ArtworkChoice> = {}
    for (const [id, entry] of Object.entries(value.artwork)) {
      if (!isRecord(entry)) continue
      const choice: ArtworkChoice = {}
      if (typeof entry.posterPath === 'string') choice.posterPath = entry.posterPath
      if (typeof entry.backdropPath === 'string') choice.backdropPath = entry.backdropPath
      if (choice.posterPath || choice.backdropPath) cleaned[id] = choice
    }
    if (Object.keys(cleaned).length) artwork = cleaned
  }
  return {
    ...(artwork ? { artwork } : {}),
    enabled,
    order: normalizeOrder(value.order),
    hidden,
    people,
  }
}

let current: Preferences = normalizePreferences(readJson<unknown>(STORAGE_KEY, null))
const subscribers = new Set<() => void>()
function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function updateLabs(changes: Partial<Preferences>) {
  current = { ...current, ...changes }
  writeJson(STORAGE_KEY, current)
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
    if (key === 'updates') return enabled.follow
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
