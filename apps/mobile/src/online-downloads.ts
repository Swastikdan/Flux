import { FluxStorage } from 'app-fluxstorage'
import { MOVY_API_BASE, NETWORK_TIMEOUTS } from '@/config/endpoints'
import { nativeLibrary } from '@/local-library'
import { tmdbImdbId } from '@/online'
import type { OfflineDownload } from '@/server/downloads'
import { readText, writeText } from '@/storage'

const ACCOUNT = 'flux.download-account.v1'
const DEVICE = 'flux.download-device.v1'

type Account = { username: string; token: string; deviceId: string }
export type OnlineDownloadRef = {
  title: string
  mediaType: 'movie' | 'tv'
  tmdbId: number
  imdbId?: string
  year?: number
  season?: number
  episode?: number
  certification: string
}
export type QualityOption = { quality: string; size?: string }

export function downloadAccount(): Account | undefined {
  try {
    const saved = JSON.parse(FluxStorage.read(ACCOUNT)) as Account | null
    if (saved?.username && saved.token && saved.deviceId) return saved
  } catch {}
}

export function signOutDownloadAccount() {
  FluxStorage.remove(ACCOUNT)
}

async function request<T>(path: string, account?: Account, body?: object): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), NETWORK_TIMEOUTS.movyMs)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (account) {
    headers.Authorization = `Bearer ${account.token}`
    headers['X-Device-Fingerprint'] = account.deviceId
  }
  if (body) headers['Content-Type'] = 'application/json'
  try {
    const response = await fetch(`${MOVY_API_BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers,
      signal: controller.signal,
    })
    if (response.status === 403 && !response.headers.get('content-type')?.includes('json')) {
      throw new Error('Movy is refusing requests from this connection (HTTP 403).')
    }
    if (path === '/auth/login' && (response.status === 401 || response.status === 403 || response.status === 404)) {
      throw new Error('Check your Movy username and password.')
    }
    if (response.status === 401 || response.status === 403) throw new Error('Check your download account and sign in again.')
    if (path === '/auth/register' && response.status === 409) throw new Error('This Movy username or email is already registered.')
    if (path === '/auth/register' && response.status === 400) throw new Error('Movy did not accept the username, email, or password.')
    if (response.status === 429) throw new Error('The provider download limit has been reached.')
    if (response.status === 404) throw new Error('This title is unavailable to download.')
    if (!response.ok) throw new Error(`The download provider returned HTTP ${response.status}.`)
    if (path === '/auth/register') return undefined as T
    return await response.json() as T
  } finally {
    clearTimeout(timeout)
  }
}

const USERNAME_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789'
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'

function randomString(alphabet: string, length: number) {
  const bytes = new Uint32Array(length)
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array } }).crypto
  if (typeof webCrypto?.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 0x100000000)
  }
  let value = ''
  for (let i = 0; i < length; i += 1) {
    value += alphabet[bytes[i]! % alphabet.length]!
  }
  return value
}

export function generateDownloadCredentials() {
  const username = `flux${randomString(USERNAME_ALPHABET, 10)}`
  return {
    username,
    email: `${username}@flux.app`,
    password: randomString(PASSWORD_ALPHABET, 18),
  }
}

function getOrCreateDeviceId() {
  let deviceId = readText(DEVICE)
  if (!deviceId) {
    deviceId = `flux-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    writeText(DEVICE, deviceId)
  }
  return deviceId
}

export async function signInDownloadAccount(create = false) {
  let username: string
  let password: string
  if (create) {
    let generated = generateDownloadCredentials()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await request('/auth/register', undefined, generated)
        break
      } catch (error) {
        if (attempt < 2 && error instanceof Error && error.message.includes('already registered')) {
          generated = generateDownloadCredentials()
          continue
        }
        throw error
      }
    }
    username = generated.username
    password = generated.password
  } else {
    const raw = await nativeLibrary().promptDownloadAccount(false)
    if (!raw) return
    const parsed = JSON.parse(raw) as { username: string; password: string }
    username = parsed.username
    password = parsed.password
    if (!username || !password) throw new Error('Enter your Movy username and password.')
  }
  const deviceId = getOrCreateDeviceId()
  const login = () => request<{ token: string; username: string }>('/auth/login', undefined, {
    username, password, deviceId, deviceName: 'Flux for Android',
  })
  const reply = await login().catch((error: unknown) => {
    if (create) throw new Error('Movy created the account. Sign in with your new credentials.')
    throw error
  })
  if (!reply?.token) throw new Error('The download provider did not return a session.')
  const account = { username: reply.username || username, token: reply.token, deviceId }
  FluxStorage.write(ACCOUNT, JSON.stringify(account))
  return account
}

function parameters(ref: OnlineDownloadRef) {
  return {
    title: ref.title,
    mediaType: ref.mediaType,
    tmdbId: String(ref.tmdbId),
    ...(ref.year ? { year: String(ref.year) } : {}),
    ...(ref.imdbId ? { imdbId: ref.imdbId } : {}),
    ...(ref.mediaType === 'tv' ? { season: String(ref.season), episode: String(ref.episode) } : {}),
  }
}

export async function onlineDownloadOptions(account: Account, ref: OnlineDownloadRef) {
  const imdbId = ref.imdbId ?? await tmdbImdbId(ref.mediaType, ref.tmdbId).catch(() => undefined)
  const query = Object.entries(parameters({ ...ref, imdbId }))
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
  const reply = await request<{ options?: QualityOption[]; quota?: { remaining?: number } }>(
    `/user/${encodeURIComponent(account.username)}/downloads/options?${query}`, account,
  )
  return { options: reply.options ?? [], remaining: reply.quota?.remaining, imdbId }
}

const requesting = new Set<string>()

export async function queueOnlineDownload(account: Account, ref: OnlineDownloadRef, quality: string) {
  const key = JSON.stringify(['movy', ref.mediaType, ref.tmdbId, ref.season, ref.episode, quality])
  if (requesting.has(key)) return
  requesting.add(key)
  try {
    const items = JSON.parse(await nativeLibrary().listDownloads()) as OfflineDownload[]
    if (items.some((item) => item.key === key && item.status !== 'failed' && item.status !== 'paused')) return
    // The provider charges one download credit per successful POST.
    const reply = await request<{ url: string; filename: string }>(
      `/user/${encodeURIComponent(account.username)}/downloads`, account, { ...parameters(ref), quality },
    )
    if (!reply?.url?.startsWith('https://') || !reply.filename) throw new Error('The provider did not return a video link.')
    await nativeLibrary().queueDownload(key, reply.url, '', ref.mediaType === 'tv'
      ? `${ref.title} · S${ref.season} E${ref.episode} · ${quality}` : `${ref.title} · ${quality}`, reply.filename, ref.certification)
  } finally {
    requesting.delete(key)
  }
}
