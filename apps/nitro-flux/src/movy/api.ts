import type { Title } from '@/data/catalog'
import { tmdbImdbId } from '@/online'

const API = 'https://backend.movy.sx/v1'

export type MovyAccount = { username: string; token: string; deviceId: string }
export type MovyAccountRecord = MovyAccount & {
  generatedPassword?: string
  createdAt?: number
  quota?: MovyQuota
}
export type MovyMedia = {
  title: string
  mediaType: 'movie' | 'tv'
  tmdbId: number
  year?: number
  season?: number
  episode?: number
  imdbId?: string
}
export type MovyOption = { quality: string; size?: string }
export type MovyQuota = { limit: number; used: number; remaining: number; resetAt: string | null }

/** A Movy response that was not successful, with the status used for account rotation. */
export class MovyError extends Error {
  readonly status: number
  readonly retryAfterSeconds: number | null

  constructor(message: string, status: number, retryAfterSeconds: number | null = null) {
    super(message)
    this.name = 'MovyError'
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function retryAfter(response: { headers: { get(name: string): string | null } }) {
  const header = response.headers.get('retry-after')
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds > 0) return seconds
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : null
}

async function request<T>(path: string, body?: object, account?: MovyAccount): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  let response: Awaited<ReturnType<typeof fetch>>
  try {
    response = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(account ? { Authorization: `Bearer ${account.token}`, 'X-Device-Fingerprint': account.deviceId } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch {
    throw new Error(controller.signal.aborted
      ? 'Movy took too long to respond. Try again.'
      : 'Could not reach Movy. Check your connection and try again.')
  } finally {
    clearTimeout(timer)
  }
  const data = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null
  if (!response.ok) {
    const error = data?.message ?? data?.error
    throw new MovyError(
      typeof error === 'string' ? error : `Movy returned HTTP ${response.status}.`,
      response.status,
      retryAfter(response),
    )
  }
  if (!data) throw new Error('Movy returned an incomplete response.')
  return data as T
}

export async function loginMovy(username: string, password: string, deviceId: string) {
  const account = await request<{ token?: string; username?: string }>('/auth/login', {
    username, password, deviceId, deviceName: 'Flux Beta for Android',
  })
  if (!account.token) throw new Error('Movy did not return a session.')
  return { username: account.username || username, token: account.token, deviceId }
}

/** Register a generated account, then sign in. Movy has no email verification. */
export async function registerMovy(username: string, password: string, deviceId: string) {
  await request('/auth/register', { username, email: `${username}@flux.app`, password })
  return loginMovy(username, password, deviceId)
}

export async function movyMedia(title: Title, season?: number, episode?: number): Promise<MovyMedia> {
  const mediaType = title.kind === 'series' ? 'tv' : 'movie'
  const imdbId = await tmdbImdbId(mediaType, title.tmdbId).catch(() => undefined)
  return {
    title: title.name, mediaType, tmdbId: title.tmdbId,
    ...(title.year ? { year: title.year } : {}),
    ...(imdbId ? { imdbId } : {}),
    ...(mediaType === 'tv' ? { season: season ?? 1, episode: episode ?? 1 } : {}),
  }
}

function downloadPath(account: MovyAccount) {
  return `/user/${encodeURIComponent(account.username)}/downloads`
}

export async function movyOptions(account: MovyAccount, media: MovyMedia) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(media)) query.set(key, String(value))
  const result = await request<{ options?: MovyOption[]; quota?: MovyQuota }>(`${downloadPath(account)}/options?${query}`, undefined, account)
  return { options: (result.options ?? []).filter((option) => typeof option.quality === 'string'), quota: result.quota }
}

export async function grantMovyDownload(account: MovyAccount, media: MovyMedia, quality: string) {
  // One successful POST consumes one Movy credit.
  const source = await request<{
    url?: string
    filename?: string
    limit?: number
    remaining?: number
    resetAt?: string | null
  }>(downloadPath(account), {
    ...media, tmdbId: String(media.tmdbId), quality,
    ...(media.mediaType === 'tv' ? { season: String(media.season), episode: String(media.episode) } : {}),
  }, account)
  if (!source.url || !source.url.startsWith('https://')) throw new Error('Movy has no valid download source for this title.')
  const quota = source.limit != null && source.remaining != null
    ? { limit: source.limit, used: Math.max(0, source.limit - source.remaining), remaining: source.remaining, resetAt: source.resetAt ?? null }
    : undefined
  return { url: source.url, filename: source.filename ?? '', quota }
}
