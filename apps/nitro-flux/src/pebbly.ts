import type { WatchStatus } from '@/watchlist'

export const PEBBLY_URL = 'https://pebbly.swastik.workers.dev'

export type PebblyStatus = 'watch-later' | 'watching' | 'done' | 'dropped'
export type PebblyMediaType = 'movie' | 'tv'

export type PebblyItem = {
  tmdbId: number
  mediaType: PebblyMediaType
  inWatchlist: boolean
  progressStatus: PebblyStatus | null
  title: string | null
  image: string | null
  rating: number | null
  releaseDate: string | null
  overview: string | null
  updatedAt: number
}

export type PebblyPushItem = {
  tmdbId: number
  mediaType: PebblyMediaType
  inWatchlist: boolean
  progressStatus?: WatchStatus
  title?: string
  image?: string
  rating?: number
  releaseDate?: string
  overview?: string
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

type HttpInit = {
  method?: 'GET' | 'PATCH'
  headers?: Record<string, string>
  body?: string
}

type HttpResponse = {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

async function request(url: string, token: string, init: HttpInit) {
  let response: HttpResponse
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    }) as HttpResponse
  } catch {
    throw new Error('Could not reach Pebbly. Check the server address and your connection.')
  }
  if (response.status === 401) throw new PebblyAuthError()
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(body || `Pebbly returned ${response.status}.`)
  }
  return response
}

export async function loadPebblyWatchlist(baseUrl: string, token: string): Promise<PebblyItem[]> {
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, { method: 'GET' })
  const body = await response.json() as { items?: PebblyItem[] }
  return Array.isArray(body.items) ? body.items : []
}

export async function pushPebblyWatchlist(baseUrl: string, token: string, items: PebblyPushItem[]): Promise<PebblyItem[]> {
  if (!items.length) return []
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, {
    method: 'PATCH',
    body: JSON.stringify({ items }),
  })
  const body = await response.json() as { items?: PebblyItem[] }
  return Array.isArray(body.items) ? body.items : []
}
