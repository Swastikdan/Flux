import { Platform } from 'nitro-ui-core'
import { isMacOS } from 'nitro-ui-desktop'
import type { WatchStatus } from '@/watchlist'

export const PEBBLY_URL = 'https://pebbly.swastik.workers.dev'

export type PebblyStatus = 'watch-later' | 'watching' | 'done' | 'dropped'
export function pebblyPlaybackStatus(
  current: { inWatchlist: boolean; progressStatus?: PebblyStatus | null } | undefined,
  started: boolean,
  done: boolean,
): PebblyStatus | null {
  if ((!started && !done) || current?.inWatchlist === false) return null
  const target = done ? 'done' : 'watching'
  return current?.progressStatus === target ? null : target
}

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

export function pebblyKey(item: Pick<PebblyItem, 'tmdbId' | 'mediaType'>) {
  return `${item.mediaType}:${item.tmdbId}`
}

// Network activity never hides the last snapshot. A pending edit can override
// membership or status without supplying all of the cached display metadata.
export function pebblyWatchlistView(
  linked: boolean,
  items: PebblyItem[],
  pending: PebblyPushItem[],
) {
  const byKey = new Map<string, PebblyItem | PebblyPushItem>()
  if (!linked) return byKey
  for (const item of items) byKey.set(pebblyKey(item), item)
  for (const edit of pending) {
    const key = pebblyKey(edit)
    byKey.set(key, { ...byKey.get(key), ...edit })
  }
  return byKey
}

// Playback and manual status changes replace the queued edit for a title.
// Retain an unsent reaction (including an explicit clear) until acknowledged.
export function queuePebblyEdit(pending: PebblyPushItem[], edit: PebblyPushItem) {
  const same = (item: PebblyPushItem) =>
    item.tmdbId === edit.tmdbId && item.mediaType === edit.mediaType
  const previous = pending.find(same)
  const next =
    edit.inWatchlist && edit.reaction === undefined && previous?.reaction !== undefined
      ? { ...edit, reaction: previous.reaction }
      : edit
  return [...pending.filter((item) => !same(item)), next]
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
  constructor(
    readonly status: number,
    message: string,
  ) {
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

export type PebblyLinkPayload = { url: string; token: string } | { url: string; linked: true }

export type PebblyLinkChallenge = {
  url: string
  deviceCode: string
  userCode: string
  verificationUrl: string
  expiresAt: number
  interval: number
}

export type PebblyDevicePollResult =
  | { status: 'authorization_pending' }
  | { status: 'approved'; token: string }
  | { status: 'expired_token' | 'consumed' | 'invalid'; error?: string }

/**
 * A Pebbly `/connect-flux` hand-off, e.g.
 * `flux://pebbly?linked=1&url=https%3A%2F%2Fpebbly.swastik.workers.dev` or
 * `flux://pebbly?token=flux_…&url=https%3A%2F%2Fpebbly.swastik.workers.dev`.
 */
export function parsePebblyLink(raw: string): PebblyLinkPayload | null {
  const value = raw.trim()
  const prefix = 'flux://pebbly'
  if (!value.toLowerCase().startsWith(prefix)) return null
  let suffix = value.slice(prefix.length)
  if (suffix.startsWith('/')) suffix = suffix.slice(1)
  if (suffix && !suffix.startsWith('?') && !suffix.startsWith('#')) return null
  const query = suffix.replace(/^[?#]/, '').split('#')[0] ?? ''
  const params = new URLSearchParams(query)
  const token = params.get('token')?.trim() ?? ''
  const linked = params.get('linked') === '1'
  const url = params.get('url')?.trim() || PEBBLY_URL
  if (!/^https:\/\//i.test(url) || !isPebblyHost(url)) return null
  if (token.startsWith('flux_')) return { url: pebblyBaseUrl(url), token }
  if (linked) return { url: pebblyBaseUrl(url), linked: true }
  return null
}

/** Where the native Android/iOS shells leave an incoming Pebbly hand-off. */
export const PEBBLY_LINK_KEY = 'flux.pebbly.link.v1'

const PEBBLY_HOSTS = new Set([
  PEBBLY_URL.toLowerCase(),
  'https://pebbly-preview.swastik.workers.dev',
])

function isPebblyHost(value: string) {
  return PEBBLY_HOSTS.has(value.trim().replace(/\/+$/, '').toLowerCase())
}

type HttpInit = {
  method?: 'GET' | 'PATCH' | 'POST'
  headers?: Record<string, string>
  body?: string
}

type HttpResponse = {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

async function requestPublic(url: string, init: HttpInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    return (await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })) as HttpResponse
  } catch {
    throw new Error('Could not reach Pebbly. Check the server address and your connection.')
  } finally {
    clearTimeout(timer)
  }
}

export async function startPebblyLink(
  baseUrl: string,
  deviceName?: string,
): Promise<PebblyLinkChallenge> {
  const base = pebblyBaseUrl(baseUrl)
  const label = deviceName ??
    (isMacOS() ? 'Flux on Mac' : Platform.OS === 'ios' ? 'Flux on iPhone' : 'Flux on Android')
  const response = await requestPublic(`${base}/api/flux/device-code`, {
    method: 'POST',
    body: JSON.stringify({ deviceName: label }),
  })
  const body = (await response.json().catch(() => null)) as {
    deviceCode?: string
    userCode?: string
    verificationUrl?: string
    expiresIn?: number
    expiresAt?: number | string
    interval?: number
    error?: string
  } | null
  if (!response.ok || !body?.deviceCode || !body.userCode || !body.verificationUrl) {
    throw new Error(body?.error || `Pebbly returned ${response.status}.`)
  }
  const now = Date.now()
  let expiresAt = now + Math.max(30, Number(body.expiresIn) || 600) * 1000
  if (typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)) {
    expiresAt = body.expiresAt > 1e12 ? body.expiresAt : body.expiresAt * 1000
  } else if (typeof body.expiresAt === 'string') {
    const parsed = Date.parse(body.expiresAt)
    if (Number.isFinite(parsed)) expiresAt = parsed
  }
  return {
    url: base,
    deviceCode: body.deviceCode,
    userCode: body.userCode,
    verificationUrl: body.verificationUrl,
    expiresAt,
    interval: Math.max(2, body.interval ?? 2),
  }
}

export async function cancelPebblyLinkRequest(baseUrl: string, deviceCode: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    await fetch(`${pebblyBaseUrl(baseUrl)}/api/flux/device-code`, {
      method: 'DELETE',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode }),
    })
  } catch {
    // Best-effort cleanup; ignore if unsupported or offline.
  } finally {
    clearTimeout(timer)
  }
}

export async function pollPebblyLink(
  baseUrl: string,
  deviceCode: string,
): Promise<PebblyDevicePollResult> {
  const response = await requestPublic(`${pebblyBaseUrl(baseUrl)}/api/flux/device-token`, {
    method: 'POST',
    body: JSON.stringify({ deviceCode }),
  })
  const body = (await response.json().catch(() => null)) as {
    status?: string
    token?: string
    error?: string
  } | null
  if (body?.status === 'approved' && body.token) {
    return { status: 'approved', token: body.token }
  }
  if (
    body?.status === 'authorization_pending' ||
    body?.status === 'pending' ||
    response.status === 428
  ) {
    return { status: 'authorization_pending' }
  }
  if (
    body?.status === 'expired' ||
    body?.status === 'expired_token' ||
    response.status === 410 ||
    response.status === 404
  ) {
    return {
      status: 'expired_token',
      error: body?.error || 'The linking code expired. Request a new code.',
    }
  }
  if (body?.status === 'consumed' || body?.status === 'invalid') {
    return { status: body.status, error: body.error }
  }
  if (response.status >= 400 && response.status < 500 && response.status !== 429) {
    return { status: 'invalid', error: body?.error || `Pebbly returned ${response.status}.` }
  }
  throw new Error(body?.error || `Pebbly returned ${response.status}.`)
}

async function request(url: string, token: string, init: HttpInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  let response: HttpResponse
  try {
    response = (await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })) as HttpResponse
  } catch {
    throw new Error('Could not reach Pebbly. Check the server address and your connection.')
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 401) throw new PebblyAuthError()
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new PebblyResponseError(
      response.status,
      body?.error || `Pebbly returned ${response.status}.`,
    )
  }
  return response
}

export async function loadPebblyWatchlist(baseUrl: string, token: string): Promise<PebblyItem[]> {
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, {
    method: 'GET',
  })
  const body = (await response.json()) as { items?: PebblyItem[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned an invalid watchlist.')
  return body.items
}

export async function pushPebblyWatchlist(
  baseUrl: string,
  token: string,
  items: PebblyPushItem[],
): Promise<PebblyItem[]> {
  if (!items.length) return []
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/watchlist`, token, {
    method: 'PATCH',
    body: JSON.stringify({ items }),
  })
  const body = (await response.json()) as { items?: PebblyItem[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned an invalid watchlist.')
  return body.items
}

export async function loadPebblyCollections(
  baseUrl: string,
  token: string,
  change?: PebblyCollectionChange,
) {
  const response = await request(
    `${pebblyBaseUrl(baseUrl)}/api/flux/collections`,
    token,
    change
      ? {
          method: 'PATCH',
          body: JSON.stringify(change),
        }
      : { method: 'GET' },
  )
  const body = (await response.json()) as { collections?: PebblyCollection[] }
  if (!Array.isArray(body.collections)) throw new Error('Pebbly returned invalid collections.')
  return body.collections
}

export type PebblyPlaybackProgress = {
  tmdbId: number
  mediaType: PebblyMediaType
  season: number | null
  episode: number | null
  position: number
  duration: number
  played: boolean
  title: string | null
  image: string | null
  releaseDate: string | null
  updatedAt: number
}

export type PebblyPlaybackProgressPush = {
  tmdbId: number
  mediaType: PebblyMediaType
  season?: number | null
  episode?: number | null
  position: number
  duration: number
  played?: boolean
  clear?: boolean
  title?: string
  image?: string
  releaseDate?: string
  updatedAt?: number
}

export async function loadPebblyProgress(
  baseUrl: string,
  token: string,
): Promise<PebblyPlaybackProgress[]> {
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/progress`, token, {
    method: 'GET',
  })
  const body = (await response.json()) as { items?: PebblyPlaybackProgress[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned invalid playback progress.')
  return body.items
}

export async function pushPebblyProgress(
  baseUrl: string,
  token: string,
  items: PebblyPlaybackProgressPush[],
): Promise<PebblyPlaybackProgress[]> {
  if (!items.length) return []
  const response = await request(`${pebblyBaseUrl(baseUrl)}/api/flux/progress`, token, {
    method: 'PATCH',
    body: JSON.stringify({ items }),
  })
  const body = (await response.json()) as { items?: PebblyPlaybackProgress[] }
  if (!Array.isArray(body.items)) throw new Error('Pebbly returned invalid playback progress.')
  return body.items
}

export async function canPreview(base: string, token: string) {
  if (!token || !isPebblyHost(base)) return false
  const response = await request(`${pebblyBaseUrl(base)}/api/flux/playback`, token, { method: 'GET' })
  return ((await response.json()) as { allowed?: boolean }).allowed === true
}

export async function previewUrl(
  base: string,
  token: string,
  target: PebblyPlaybackProgressPush,
) {
  if (!token || !isPebblyHost(base)) throw new Error('Link Pebbly to play online.')
  const response = await request(`${pebblyBaseUrl(base)}/api/flux/playback`, token, {
    method: 'POST',
    body: JSON.stringify(target),
  })
  const { url } = (await response.json()) as { url?: string }
  const path = target.mediaType === 'movie'
    ? `movie/${target.tmdbId}`
    : `tv/${target.tmdbId}/${target.season}/${target.episode}`
  if (typeof url !== 'string' || !url.startsWith(`https://www.vidy.st/${path}?`) ||
      !/^[a-zA-Z0-9:/?&=._-]+$/.test(url)) throw new Error('Invalid player address.')
  return url
}
