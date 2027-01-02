import { QueryClient } from '@tanstack/react-query'
import { getTitle, isStoredTitle, registerOnlineTitle, type Title } from '@/data/catalog'
import { familyLevels, type FamilyLevel } from '@/family'
import type { ServerSession } from '@/server/transport'
import { isRecord, readJson, writeText } from '@/storage'

const QUERY_CACHE_KEY = 'flux.query-cache.v1'
const PERSIST_MAX_AGE = 24 * 60 * 60_000
const PERSIST_MAX_ENTRIES = 80
const PERSIST_MAX_LENGTH = 2 * 1024 * 1024
const INVALIDATED_CACHE_PREFIXES: (readonly unknown[])[] = []
let hydrated = false
let restoring = false

type PersistedQuery = {
  queryKey: readonly unknown[]
  queryHash: string
  data: unknown
  updatedAt: number
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      gcTime: PERSIST_MAX_AGE,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
})

function registerCachedTitles(data: unknown) {
  if (!data || typeof data !== 'object') return
  if (Array.isArray(data)) {
    for (const item of data) registerCachedTitles(item)
    return
  }
  if (isStoredTitle(data) && data.source === 'online') {
    if (!getTitle(data.id)) registerOnlineTitle(data)
    return
  }
  const record = data as Record<string, unknown>
  if (Array.isArray(record.rows)) registerCachedTitles(record.rows)
  if (Array.isArray(record.featured)) registerCachedTitles(record.featured)
  if (Array.isArray(record.items)) registerCachedTitles(record.items)
  if (Array.isArray(record.parts)) registerCachedTitles(record.parts)
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function positiveId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

// Only restore complete keys. Prefixes are useful for eviction, never for data.
function shouldPersistKey(key: readonly unknown[]): boolean {
  const [scope, kind] = key
  if (scope === 'person')
    return key.length === 3 && (positiveId(kind) || nonempty(kind)) && nonempty(key[2])
  if (scope !== 'online') return false
  switch (kind) {
    case 'home':
      return key.length === 5 && key.every(nonempty)
    case 'title':
      return key.length === 6 && key.every(nonempty)
    case 'artwork':
      return key.length === 3 && nonempty(key[2])
    case 'season': {
      const [, , title, season, language] = key
      return (
        key.length === 5 &&
        nonempty(title) &&
        typeof season === 'number' &&
        Number.isSafeInteger(season) &&
        season >= 0 &&
        nonempty(language)
      )
    }
    case 'collection':
      return key.length === 4 && positiveId(key[2]) && nonempty(key[3])
    case 'recommendations':
      return key.length === 4 && key.every(nonempty)
    case 'trending':
      return (
        key.length === 5 &&
        nonempty(key[2]) &&
        familyLevels.some((level) => level === key[3]) &&
        nonempty(key[4])
      )
    case 'search': {
      const [, , media, language, term, family, region] = key
      return (
        key.length === 7 &&
        (media === 'movie' || media === 'tv' || media === 'all') &&
        nonempty(language) &&
        nonempty(term) &&
        familyLevels.some((level) => level === family) &&
        nonempty(region)
      )
    }
    default:
      return false
  }
}

function isOnlineTitle(value: unknown): value is Title {
  return (
    isStoredTitle(value) &&
    value.source === 'online' &&
    positiveId(value.tmdbId) &&
    value.id === `online-${value.kind === 'series' ? 'tv' : 'movie'}-${value.tmdbId}`
  )
}

function isCachedQueryData(queryKey: readonly unknown[], data: unknown): boolean {
  if (queryKey[0] === 'person') {
    return (
      data === null ||
      (isRecord(data) &&
        typeof data.name === 'string' &&
        Array.isArray(data.credits) &&
        (typeof queryKey[1] !== 'number' || data.id === queryKey[1]) &&
        data.credits.every((credit) => isRecord(credit) && isOnlineTitle(credit.title)))
    )
  }
  switch (queryKey[1]) {
    case 'home':
      return (
        isRecord(data) &&
        Array.isArray(data.featured) &&
        data.featured.every(isOnlineTitle) &&
        Array.isArray(data.rows) &&
        data.rows.every(
          (row) =>
            isRecord(row) &&
            typeof row.key === 'string' &&
            typeof row.title === 'string' &&
            Array.isArray(row.items) &&
            row.items.every(isOnlineTitle),
        )
      )
    case 'title':
      return data === null || (isOnlineTitle(data) && data.id === queryKey[2])
    case 'artwork':
      return (
        isRecord(data) &&
        Array.isArray(data.posters) &&
        data.posters.every((path) => typeof path === 'string') &&
        Array.isArray(data.backdrops) &&
        data.backdrops.every((path) => typeof path === 'string')
      )
    case 'season':
      return (
        Array.isArray(data) &&
        data.every(
          (item) =>
            isRecord(item) &&
            item.titleId === queryKey[2] &&
            item.season === queryKey[3] &&
            typeof item.name === 'string' &&
            typeof item.episode === 'number',
        )
      )
    case 'collection':
      return (
        isRecord(data) &&
        data.id === queryKey[2] &&
        typeof data.name === 'string' &&
        Array.isArray(data.parts) &&
        data.parts.every(isOnlineTitle)
      )
    case 'trending':
    case 'search':
    case 'recommendations':
      return Array.isArray(data) && data.every(isOnlineTitle)
    default:
      return false
  }
}

function matchesCatalog(
  key: readonly unknown[],
  language: string,
  region: string,
  familyRegion: string,
) {
  switch (key[1]) {
    case 'home':
      return key[2] === language && key[3] === region && key[4] === familyRegion
    case 'title':
      return key[3] === language && key[4] === region && key[5] === familyRegion
    case 'trending':
      return key[2] === language && key[4] === familyRegion
    case 'search':
      return key[3] === language && key[6] === familyRegion
    case 'recommendations':
    case 'collection':
      return key[3] === language
    default:
      return false
  }
}

export function hydrateQueryCache(language: string, region: string, familyRegion = region) {
  if (hydrated) return
  hydrated = true
  restoring = true
  try {
    const saved = readJson<PersistedQuery[]>(QUERY_CACHE_KEY, [], PERSIST_MAX_LENGTH)
    const now = Date.now()
    const cutoff = now - PERSIST_MAX_AGE
    for (const entry of saved.slice(0, PERSIST_MAX_ENTRIES)) {
      if (!entry || !Array.isArray(entry.queryKey) || entry.data === undefined) continue
      if (
        !Number.isSafeInteger(entry.updatedAt) ||
        entry.updatedAt < cutoff ||
        entry.updatedAt > now
      )
        continue
      if (!shouldPersistKey(entry.queryKey) || !isCachedQueryData(entry.queryKey, entry.data))
        continue
      if (
        INVALIDATED_CACHE_PREFIXES.some((prefix) =>
          prefix.every((part, index) => part === entry.queryKey[index]),
        )
      )
        continue
      if ((queryClient.getQueryState(entry.queryKey)?.dataUpdatedAt ?? 0) >= entry.updatedAt)
        continue
      if (matchesCatalog(entry.queryKey, language, region, familyRegion))
        registerCachedTitles(entry.data)
      queryClient.setQueryData(entry.queryKey, entry.data, { updatedAt: entry.updatedAt })
    }
  } finally {
    INVALIDATED_CACHE_PREFIXES.length = 0
    restoring = false
  }
}

let persistTimer: ReturnType<typeof setTimeout> | undefined
type SerializedQuery = { data: unknown; updatedAt: number; json: string }
let serializedQueries = new Map<string, SerializedQuery>()

function schedulePersist() {
  if (persistTimer !== undefined) return
  persistTimer = setTimeout(() => {
    try {
      const cache = queryClient.getQueryCache()
      const entries = cache
        .getAll()
        .filter((query) => shouldPersistKey(query.queryKey))
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      const unused = entries.filter(
        (query) => query.state.fetchStatus === 'idle' && !query.getObserversCount(),
      )
      for (const query of unused.slice(PERSIST_MAX_ENTRIES)) cache.remove(query)
      const next = new Map<string, SerializedQuery>()
      let length = 2
      for (const query of entries) {
        if (next.size === PERSIST_MAX_ENTRIES) break
        const { queryHash, queryKey, state } = query
        if (!cache.get(queryHash) || state.status !== 'success' || state.data === undefined)
          continue
        const previous = serializedQueries.get(queryHash)
        const entry =
          previous && previous.data === state.data && previous.updatedAt === state.dataUpdatedAt
            ? previous
            : {
                data: state.data,
                updatedAt: state.dataUpdatedAt,
                json: JSON.stringify({
                  queryKey,
                  queryHash,
                  data: state.data,
                  updatedAt: state.dataUpdatedAt,
                } satisfies PersistedQuery),
              }
        if (length + entry.json.length + 1 > PERSIST_MAX_LENGTH) continue
        next.set(queryHash, entry)
        length += entry.json.length + 1
      }
      const previousEntries = serializedQueries.values()
      const entriesToWrite = [...next.values()]
      const unchanged =
        next.size === serializedQueries.size &&
        entriesToWrite.every((entry) => entry === previousEntries.next().value)
      // A first empty write can invalidate a snapshot that has not been restored yet.
      if (!unchanged || !next.size)
        writeText(QUERY_CACHE_KEY, `[${entriesToWrite.map((entry) => entry.json).join(',')}]`)
      serializedQueries = next
    } finally {
      persistTimer = undefined
    }
  }, 450)
}

queryClient.getQueryCache().subscribe((event) => {
  if (restoring) return
  if (event.type !== 'removed' && !(event.type === 'updated' && event.action.type === 'success'))
    return
  if (shouldPersistKey(event.query.queryKey)) schedulePersist()
})

export function clearPersistedQueries(prefix: readonly unknown[]) {
  if (!hydrated) INVALIDATED_CACHE_PREFIXES.push(prefix)
  queryClient.removeQueries({ queryKey: prefix })
  schedulePersist()
}

export const queryKeys = {
  onlineHome: (language: string, region: string, familyRegion: string) =>
    ['online', 'home', language, region, familyRegion] as const,
  onlineTrending: (language: string, familyLevel: FamilyLevel = 'off', familyRegion = 'US') =>
    ['online', 'trending', language, familyLevel, familyRegion] as const,
  onlineTitle: (id: string, language: string, region: string, familyRegion: string) =>
    ['online', 'title', id, language, region, familyRegion] as const,
  onlineArtwork: (id: string) => ['online', 'artwork', id] as const,
  onlineSeason: (titleId: string, season: number, language: string) =>
    ['online', 'season', titleId, season, language] as const,
  onlineRecommendations: (titleId: string, language: string) =>
    ['online', 'recommendations', titleId, language] as const,
  onlineCollection: (collectionId: number, language: string) =>
    ['online', 'collection', collectionId, language] as const,
  onlineSearch: (
    query: string,
    kind: 'movie' | 'tv' | 'all',
    language: string,
    familyLevel: FamilyLevel = 'off',
    familyRegion = 'US',
  ) => ['online', 'search', kind, language, query.trim(), familyLevel, familyRegion] as const,
  personDetails: (id: number | undefined, name: string, language: string) =>
    ['person', id ?? name.trim().toLowerCase(), language] as const,
  following: (
    language: string,
    region: string,
    date: string,
    people: readonly { id: number; name: string }[],
  ) => ['following', language, region, date, people] as const,
  previewAccess: (url: string, generation: number) =>
    ['pebbly', 'preview-access', url, generation] as const,
  serverSearch: (session: ServerSession | null, term: string) =>
    [
      'server',
      'search',
      session?.serverId,
      session?.user.id,
      session?.connectedAt,
      term.trim(),
    ] as const,
  artwork: (url: string) => ['artwork', url] as const,
}
