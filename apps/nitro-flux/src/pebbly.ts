import type { WatchStatus } from '@/watchlist'

export const PEBBLY_URL = 'https://pebbly.swastik.workers.dev'

export type PebblyStatus = 'watch-later' | 'watching' | 'done' | 'dropped'
export type PebblyMediaType = 'movie' | 'tv'

export type PebblyItem = {
  tmdbId: number
  mediaType: PebblyMediaType
  inWatchlist: boolean
  progressStatus: PebblyStatus | null
  /** Pebbly's reaction value (`loved`, `liked`, `mixed`, `not-for-me`). */
  reaction?: string | null
  title: string | null
  image: string | null
  rating: number | null
  releaseDate: string | null
  overview: string | null
  updatedAt: number
}

export type PebblyTitle = {
  tmdbId: number
  mediaType: PebblyMediaType
  title?: string
  image?: string
  rating?: number
  releaseDate?: string
  overview?: string
}

export type PebblyPushItem = PebblyTitle & {
  inWatchlist: boolean
  progressStatus?: WatchStatus
  reaction?: string | null
}

export type PebblyCollection = {
  id: string
  name: string
  readonly: boolean
  items: PebblyTitle[]
}

export type PebblyCollectionChange =
  | { op: 'create' | 'rename'; id: string; name: string }
  | { op: 'delete'; id: string }
  | { op: 'add' | 'remove'; id: string; item: PebblyTitle }
  | { op: 'reorder'; id: string; items: Pick<PebblyTitle, 'tmdbId' | 'mediaType'>[] }

export class PebblyResponseError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export class PebblyAuthError extends Error {
  constructor() {
    super('Pebbly rejected this device token. Generate a new one in Pebbly and reconnect.')
    this.name = 'PebblyAuthError'
  }
}

export function pebblyBaseUrl(value: string) {
  return (value.trim() || PEBBLY_URL).replace(/\/+$/, '')
}

/**
 * A Pebbly "Connect Flux" hand-off, e.g.
 * `flux://pebbly?token=flux_…&url=https%3A%2F%2Fpebbly.swastik.workers.dev`.
 */
export function parsePebblyLink(raw: string): { url: string; token: string } | null {
  const value = raw.trim()
  const prefix = 'flux://pebbly'
  if (!value.toLowerCase().startsWith(prefix)) return null
  const suffix = value.slice(prefix.length)
  if (suffix && !suffix.startsWith('?')) return null
  const params = new URLSearchParams(suffix.replace(/^\?/, ''))
  const token = params.get('token')?.trim() ?? ''
  const url = params.get('url')?.trim() || PEBBLY_URL
  if (!token.startsWith('flux_')) return null
  if (!/^https:\/\//i.test(url) || !isPebblyHost(url)) return null
  return { url: pebblyBaseUrl(url), token }
}

/** Where the native Android/iOS shells leave an incoming Pebbly hand-off. */
export const PEBBLY_LINK_KEY = 'flux.pebbly.link.v1'

const PEBBLY_HOSTS = new Set([
  PEBBLY_URL,
  'https://pebbly-preview.swastik.workers.dev',
])

function isPebblyHost(value: string) {
  return PEBBLY_HOSTS.has(value.replace(/\/+$/, ''))
}

type HttpInit = {
  method?: 'GET' | 'PATCH'
  headers?: Record<string, string>
  body?: string
}

type HttpResponse = {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

async function request(url: string, token: string, init: HttpInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  let response: HttpResponse
  try {
    response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    }) as HttpResponse
  } catch {
    throw new Error('Could not reach Pebbly. Check the server address and your connection.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 401) throw new PebblyAuthError()
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null
    throw new PebblyResponseError(response.status, body?.error || `Pebbly returned ${response.status}.`)
  }
  return response
}

export async function loadPebblyWatchlist(baseUrl: string, token: string): Promise<PebblyItem[]> {
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, { method: 'GET' })
  const body = await response.json() as { items?: PebblyItem[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned an invalid watchlist.')
  return body.items
}

export async function pushPebblyWatchlist(baseUrl: string, token: string, items: PebblyPushItem[]): Promise<PebblyItem[]> {
  if (!items.length) return []
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, {
    method: 'PATCH',
    body: JSON.stringify({ items }),
  })
  const body = await response.json() as { items?: PebblyItem[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned an invalid watchlist.')
  return body.items
}

export async function loadPebblyCollections(baseUrl: string, token: string, change?: PebblyCollectionChange) {
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/collections`, token, change ? {
    method: 'PATCH', body: JSON.stringify(change),
  } : { method: 'GET' })
  const body = await response.json() as { collections?: PebblyCollection[] }
  if (!Array.isArray(body.collections)) throw new Error('Pebbly returned invalid collections.')
  return body.collections
}
