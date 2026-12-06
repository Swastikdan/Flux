import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { nativeLibrary, type LibraryFolderKind } from '@/local-library'
import {
  accountCreationBackoff,
  generatePassword,
  generateUsername,
  recordCreationFailure,
  recordReplacement,
  replacementAllowed,
  resetAccountCreationBackoff,
} from '@/movy/account'
import {
  grantMovyDownload,
  loginMovy,
  MovyError,
  registerMovy,
  type MovyAccount,
  type MovyAccountRecord,
  type MovyMedia,
  type MovyQuota,
} from '@/movy/api'
import { useApp } from '@/state'
import { readJson, writeJson } from '@/storage'

type Accounts = { active?: string; entries: MovyAccountRecord[]; deviceId?: string }
type Location = { uri: string; name: string }
type Locations = Partial<Record<LibraryFolderKind, Location>>
type NativeStatus = { state: 'missing' | 'waiting' | 'active' | 'ready' | 'failed'; bytes?: number; total?: number; reason?: number }
type Download = {
  key: string
  name: string
  kind: LibraryFolderKind
  path: string
  location: Location
  quality: string
  nativeId?: string
  url?: string
  state: 'waiting' | 'active' | 'saving' | 'completed' | 'failed'
  file?: string
  progress?: number
  error?: string
}

const ACCOUNTS = 'flux.movy.accounts.v1'
const QUEUE = 'flux.movy.queue.v1'
const LOCATIONS = 'flux.movy.locations.v1'

function newDeviceId() {
  return `flux-beta-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function folderName(media: MovyMedia) {
  const name = media.title.replace(/[\\/:*?"<>|{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 116) || 'Video'
  const year = media.year ? ` (${media.year})` : ''
  const folder = `${name}${year} {tmdb-${media.tmdbId}}`
  if (media.mediaType === 'movie') return `${folder}/${folder}`
  const season = String(media.season ?? 1).padStart(2, '0')
  const episode = String(media.episode ?? 1).padStart(2, '0')
  return `${folder}/Season ${season}/${name} - S${season}E${episode}`
}

function accountRejected(error: unknown) {
  return error instanceof MovyError && (error.status === 401 || error.status === 403 || error.status === 429)
}

function useMovyState() {
  const { preferences, registerDownloadedFolder, libraryRoots } = useApp()
  const [accounts, setAccounts] = useState<Accounts>(() => {
    const saved = readJson<Accounts>(ACCOUNTS, { entries: [] })
    return { ...saved, entries: Array.isArray(saved.entries) ? saved.entries : [] }
  })
  const [downloads, setDownloads] = useState(() => readJson<Download[]>(QUEUE, []))
  const [locations, setLocations] = useState(() => readJson<Locations>(LOCATIONS, {}))
  const accountsRef = useRef(accounts)
  accountsRef.current = accounts
  const queue = useRef(downloads)
  const locationsRef = useRef(locations)
  const working = useRef(new Set<string>())
  const registerFolder = useRef(registerDownloadedFolder)
  registerFolder.current = registerDownloadedFolder
  const roots = useRef(libraryRoots)
  roots.current = libraryRoots
  const active = accounts.entries.find((entry) => entry.username === accounts.active)

  function saveAccounts(next: Accounts) {
    accountsRef.current = next
    FluxStorage.write(ACCOUNTS, JSON.stringify(next))
    setAccounts(next)
  }

  async function createAccount(options: { automatic?: boolean } = {}) {
    if (options.automatic) {
      const backoff = accountCreationBackoff()
      if (backoff.until > Date.now()) {
        const minutes = Math.max(1, Math.ceil((backoff.until - Date.now()) / 60_000))
        throw new Error(`Too many account requests. Flux will try again in ${minutes} min.`)
      }
    }
    const current = accountsRef.current
    const deviceId = current.deviceId ?? newDeviceId()
    const username = generateUsername()
    const password = generatePassword()
    let account: MovyAccount
    try {
      account = await registerMovy(username, password, deviceId)
    } catch (error) {
      // Invalid input (for example a taken name) is not a sign of rate limiting.
      if (!(error instanceof MovyError && (error.status === 400 || error.status === 409))) {
        recordCreationFailure(error instanceof MovyError ? error.retryAfterSeconds : null)
      }
      throw error
    }
    resetAccountCreationBackoff()
    const record: MovyAccountRecord = { ...account, generatedPassword: password, createdAt: Date.now() }
    const next = accountsRef.current
    saveAccounts({
      active: record.username,
      deviceId,
      entries: [record, ...next.entries.filter((entry) => entry.username !== record.username)],
    })
    return record
  }

  async function signIn(username: string, password: string) {
    const current = accountsRef.current
    const deviceId = current.deviceId ?? newDeviceId()
    const account = await loginMovy(username.trim(), password, deviceId)
    const record: MovyAccountRecord = { ...account, createdAt: Date.now() }
    const next = accountsRef.current
    saveAccounts({
      active: record.username,
      deviceId,
      entries: [record, ...next.entries.filter((entry) => entry.username !== record.username)],
    })
    return record
  }

  function selectAccount(username: string) {
    saveAccounts({ ...accountsRef.current, active: username })
  }

  function removeAccount(username: string) {
    const current = accountsRef.current
    const entries = current.entries.filter((entry) => entry.username !== username)
    saveAccounts({ ...current, entries, active: current.active === username ? entries[0]?.username : current.active })
  }

  function saveQuota(username: string, quota: MovyQuota) {
    const current = accountsRef.current
    saveAccounts({
      ...current,
      entries: current.entries.map((entry) => entry.username === username ? { ...entry, quota } : entry),
    })
  }

  function markSpent(username: string, error: MovyError) {
    const current = accountsRef.current
    const account = current.entries.find((entry) => entry.username === username)
    if (!account) return
    const limit = account.quota?.limit ?? 0
    const resetAt = error.status === 429 && error.retryAfterSeconds
      ? new Date(Date.now() + error.retryAfterSeconds * 1000).toISOString()
      : account.quota?.resetAt ?? null
    saveAccounts({
      ...current,
      entries: current.entries.map((entry) => entry.username === username
        ? { ...entry, quota: { limit, used: limit, remaining: 0, resetAt } }
        : entry),
    })
  }

  async function chooseFolder(kind: LibraryFolderKind) {
    const uri = await nativeLibrary().pickFolder()
    if (!uri) return
    if (Object.entries(locationsRef.current).some(([key, value]) => key !== kind && value.uri === uri)
      || roots.current.some((root) => root.uri === uri && (root.kind ?? 'movies') !== kind)) {
      throw new Error('Choose separate folders for movies and TV episodes.')
    }
    await nativeLibrary().checkDownloadFolder(uri)
    const scanned = JSON.parse(await nativeLibrary().scanFolder(uri)) as { name?: string }
    const next = { ...locationsRef.current, [kind]: { uri, name: scanned.name || 'Media folder' } }
    locationsRef.current = next
    writeJson(LOCATIONS, next)
    setLocations(next)
  }

  function update(key: string, item: Download | null) {
    const next = item == null ? queue.current.filter((entry) => entry.key !== key)
      : queue.current.some((entry) => entry.key === key)
        ? queue.current.map((entry) => entry.key === key ? item : entry)
        : [item, ...queue.current]
    FluxStorage.write(QUEUE, JSON.stringify(next))
    queue.current = next
    setDownloads(next)
  }

  async function enqueue(record: Download) {
    if (!record.url) throw new Error('Request a fresh download from the title.')
    const nativeId = await nativeLibrary().enqueueVideo(record.url, record.name, preferences.downloadsOnWifiOnly)
    try {
      update(record.key, { ...record, nativeId, state: 'waiting', error: undefined })
    } catch (error) {
      await nativeLibrary().removeVideoDownload(nativeId).catch(() => {})
      throw error
    }
  }

  async function grant(media: MovyMedia, quality: string) {
    const current = accountsRef.current
    const active = current.entries.find((entry) => entry.username === current.active)
    const candidates = [
      ...(active && (active.quota == null || active.quota.remaining > 0) ? [active] : []),
      ...current.entries.filter((entry) =>
        entry.username !== active?.username && (entry.quota == null || entry.quota.remaining > 0)),
    ]
    const canCreate = preferences.movyAutoCreateAccount && replacementAllowed(preferences.movyAccountCap)
    if (!candidates.length && !canCreate) {
      throw new Error(current.entries.length
        ? 'The download limit has been reached.'
        : 'Create or sign in to a Movy account first.')
    }
    let lastError: unknown = null
    for (const candidate of candidates) {
      try {
        if (candidate.username !== current.active) selectAccount(candidate.username)
        const source = await grantMovyDownload(candidate, media, quality)
        if (source.quota) saveQuota(candidate.username, source.quota)
        return { source, account: candidate }
      } catch (error) {
        lastError = error
        if (!accountRejected(error)) throw error
        markSpent(candidate.username, error as MovyError)
      }
    }
    if (canCreate) {
      try {
        const replacement = await createAccount({ automatic: true })
        recordReplacement()
        const source = await grantMovyDownload(replacement, media, quality)
        if (source.quota) saveQuota(replacement.username, source.quota)
        return { source, account: replacement }
      } catch (error) {
        lastError = error
        if (!accountRejected(error)) throw error
      }
    }
    throw lastError ?? new Error('The download limit has been reached.')
  }

  async function start(media: MovyMedia, quality: string) {
    const kind = media.mediaType === 'movie' ? 'movies' : 'tv'
    const location = locationsRef.current[kind]
    if (!location) throw new Error('Choose a download folder first.')
    await nativeLibrary().checkDownloadFolder(location.uri)
    const key = [media.mediaType, media.tmdbId, media.season, media.episode, quality].join(':')
    const existing = queue.current.find((entry) => entry.key === key)
    if (working.current.has(key) || (existing && existing.state !== 'failed')) throw new Error('This download is already in your queue.')
    working.current.add(key)
    try {
      if (existing?.nativeId) await nativeLibrary().removeVideoDownload(existing.nativeId)
      const { source } = await grant(media, quality)
      const name = media.mediaType === 'movie' ? media.title : `${media.title} · S${media.season}E${media.episode}`
      const record: Download = { key, name, kind, location, path: folderName(media), quality, url: source.url, state: 'waiting' }
      try {
        await enqueue(record)
      } catch (error) {
        update(key, { ...record, state: 'failed', error: error instanceof Error ? error.message : 'Could not start transfer.' })
        throw error
      }
    } finally {
      working.current.delete(key)
    }
  }

  async function remove(key: string) {
    const entry = queue.current.find((item) => item.key === key)
    if (!entry || working.current.has(key)) return
    working.current.add(key)
    try {
      if (entry.nativeId) await nativeLibrary().removeVideoDownload(entry.nativeId)
      update(key, null)
    } finally {
      working.current.delete(key)
    }
  }

  async function retry(key: string) {
    const entry = queue.current.find((item) => item.key === key)
    if (!entry || working.current.has(key)) return
    working.current.add(key)
    try {
      const status = entry.nativeId && JSON.parse(await nativeLibrary().videoDownloadStatus(entry.nativeId)) as NativeStatus
      if (entry.file || (status && status.state === 'ready')) {
        update(key, { ...entry, state: 'waiting', error: undefined })
      } else {
        if (entry.nativeId) await nativeLibrary().removeVideoDownload(entry.nativeId)
        await enqueue(entry)
      }
    } finally {
      working.current.delete(key)
    }
  }

  useEffect(() => {
    if (Platform.OS !== 'android') return
    let mounted = true
    async function poll() {
      for (const entry of queue.current) {
        if (!mounted) return
        if (working.current.has(entry.key) || entry.state === 'completed' || entry.state === 'failed' || !entry.nativeId) continue
        working.current.add(entry.key)
        let imported = entry.file
        try {
          const native = nativeLibrary()
          const status = JSON.parse(await native.videoDownloadStatus(entry.nativeId)) as NativeStatus
          if (imported || status.state === 'ready') {
            update(entry.key, { ...entry, state: 'saving' })
            imported ??= await native.saveVideoDownload(entry.nativeId, entry.location.uri, entry.path)
            update(entry.key, { ...entry, file: imported, state: 'saving' })
            await registerFolder.current(entry.location.uri, entry.kind)
            update(entry.key, { ...entry, file: imported, state: 'completed', url: undefined, nativeId: undefined })
            await native.removeVideoDownload(entry.nativeId).catch(() => {})
          } else if (status.state === 'failed' || status.state === 'missing') {
            update(entry.key, { ...entry, state: 'failed', error: status.reason ? `Android transfer failed (${status.reason}).` : 'The Android transfer is no longer available.' })
          } else {
            const progress = status.total && status.total > 0 ? Math.floor(100 * (status.bytes ?? 0) / status.total) : undefined
            const state = status.state === 'active' ? 'active' : 'waiting'
            if (entry.progress !== progress || entry.state !== state) update(entry.key, { ...entry, state, progress })
          }
        } catch (error) {
          if (mounted) update(entry.key, { ...entry, file: imported, state: 'failed', error: error instanceof Error ? error.message : 'Could not save the download.' })
        } finally {
          working.current.delete(entry.key)
        }
      }
    }
    const timer = setInterval(() => { void poll().catch(() => {}) }, 1800)
    void poll().catch(() => {})
    return () => { mounted = false; clearInterval(timer) }
  }, [])

  return {
    accounts: accounts.entries, active, downloads, locations, chooseFolder,
    signIn, createAccount, selectAccount, removeAccount, start, retry, remove,
  }
}

const MovyContext = createContext<ReturnType<typeof useMovyState> | null>(null)

export function MovyProvider({ children }: PropsWithChildren) {
  const value = useMovyState()
  return <MovyContext.Provider value={value}>{children}</MovyContext.Provider>
}

export function useMovy() {
  const value = useContext(MovyContext)
  if (!value) throw new Error('MovyProvider is missing')
  return value
}
