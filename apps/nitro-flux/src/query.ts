import { QueryClient } from '@tanstack/react-query'
import { registerOnlineTitle, type Title } from '@/data/catalog'
import { readJson, writeJson } from '@/storage'

const QUERY_CACHE_KEY = 'flux.query-cache.v1'
const PERSIST_MAX_AGE = 24 * 60 * 60_000
const PERSIST_MAX_ENTRIES = 80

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

function isTitleLike(value: unknown): value is Title {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'id' in value &&
    'name' in value &&
    'kind' in value,
  )
}

function registerCachedTitles(data: unknown) {
  if (!data || typeof data !== 'object') return
  if (Array.isArray(data)) {
    for (const item of data) registerCachedTitles(item)
    return
  }
  if (isTitleLike(data) && data.source === 'online') {
    registerOnlineTitle(data)
    return
  }
  const record = data as Record<string, unknown>
  if (Array.isArray(record.rows)) registerCachedTitles(record.rows)
  if (Array.isArray(record.featured)) registerCachedTitles(record.featured)
  if (Array.isArray(record.items)) registerCachedTitles(record.items)
}

function shouldPersistKey(queryKey: readonly unknown[]): boolean {
  const scope = queryKey[0]
  return scope === 'online' || scope === 'person'
}

export function hydrateQueryCache() {
  const saved = readJson<PersistedQuery[]>(QUERY_CACHE_KEY, [])
  if (!Array.isArray(saved) || saved.length === 0) return
  const cutoff = Date.now() - PERSIST_MAX_AGE
  for (const entry of saved) {
    if (!entry || !Array.isArray(entry.queryKey) || entry.data === undefined) continue
    if (typeof entry.updatedAt !== 'number' || entry.updatedAt < cutoff) continue
    registerCachedTitles(entry.data)
    queryClient.setQueryData(entry.queryKey, entry.data, { updatedAt: entry.updatedAt })
  }
}

hydrateQueryCache()

let persistTimer: ReturnType<typeof setTimeout> | undefined

function schedulePersist() {
  if (persistTimer !== undefined) return
  persistTimer = setTimeout(() => {
    persistTimer = undefined
    const entries = queryClient
      .getQueryCache()
      .getAll()
      .filter((query) =>
        query.state.status === 'success' &&
        query.state.data !== undefined &&
        shouldPersistKey(query.queryKey),
      )
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
      .slice(0, PERSIST_MAX_ENTRIES)
      .map<PersistedQuery>((query) => ({
        queryKey: query.queryKey,
        queryHash: query.queryHash,
        data: query.state.data,
        updatedAt: query.state.dataUpdatedAt,
      }))
    writeJson(QUERY_CACHE_KEY, entries)
  }, 450)
}

queryClient.getQueryCache().subscribe((event) => {
  if (!event || !shouldPersistKey(event.query.queryKey)) return
  if (event.type === 'updated' || event.type === 'removed') {
    schedulePersist()
  }
})

export function clearPersistedQueries(prefix: readonly unknown[]) {
  queryClient.removeQueries({ queryKey: prefix })
  schedulePersist()
}

export const queryKeys = {
  onlineHome: (language: string, region: string) => ['online', 'home', language, region] as const,
  onlineTrending: (language: string) => ['online', 'trending', language] as const,
  onlineTitle: (id: string, language: string, region: string) => ['online', 'title', id, language, region] as const,
  onlineSeason: (titleId: string, season: number, language: string) => ['online', 'season', titleId, season, language] as const,
  onlineRecommendations: (titleId: string, language: string) => ['online', 'recommendations', titleId, language] as const,
  onlineSearch: (query: string, kind: 'movie' | 'tv' | 'all', language: string) => ['online', 'search', kind, language, query] as const,
  personDetails: (id: number | undefined, name: string, language: string) => ['person', id ?? name.toLowerCase(), language] as const,
  serverDetail: (serverId: string, titleId: string) => ['server', 'detail', serverId, titleId] as const,
  artwork: (url: string) => ['artwork', url] as const,
}
