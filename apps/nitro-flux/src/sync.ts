import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import { useSyncExternalStore } from 'react'
import { SyncClient, SyncHttpError, normalizeBackendUrl } from '@flux/sync-client/client'
import { SyncEngine, type SyncEngineState, type SyncStatus } from '@flux/sync-client/engine'
import { SYNC_PROTOCOL, type DeviceStart, type SyncRecord } from '@flux/sync-client/protocol'
import { readJson } from './storage'

export const defaultSyncUrl = 'https://flux-sync.swastik.workers.dev'
const SESSION_KEY = 'flux.sync.session.v1'
const STATE_KEY = 'flux.sync.engine.v1'

type Session = { url: string; token: string; deviceId: string; linkedAt: number }
type DeviceLink = Pick<DeviceStart, 'userCode' | 'verificationUri' | 'verificationUriComplete'> & { expiresAt: number }
const stopped: SyncStatus = { phase: 'stopped', pending: 0, lastSyncAt: null, nextAttemptAt: null, error: null }

let session = readJson<Session | null>(SESSION_KEY, null)
let engine: SyncEngine | undefined
let activeLink: AbortController | undefined
let snapshot = { account: session && { url: session.url, linkedAt: session.linkedAt }, status: stopped, link: null as DeviceLink | null }
const listeners = new Set<() => void>()
let library: { seed: (engine: SyncEngine) => void; apply: (records: SyncRecord[]) => void } | undefined

function emit(patch: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) listener()
}

function start(config: Session, seed: boolean) {
  engine?.stop()
  const client = new SyncClient({ baseUrl: config.url, deviceId: config.deviceId, token: config.token })
  const current = new SyncEngine({
    client,
    store: {
      async load() { return readJson<SyncEngineState | null>(STATE_KEY, null) },
      async save(state) {
        if (engine === current) FluxStorage.write(STATE_KEY, JSON.stringify(state))
      },
    },
    apply(records) { if (engine === current) library?.apply(records) },
  })
  engine = current
  current.subscribe((status) => { if (engine === current) emit({ status }) })
  if (seed) library?.seed(current)
  void current.start()
}

function cancelLink() {
  activeLink?.abort()
  activeLink = undefined
  emit({ link: null })
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}

async function saveSession(config: Session) {
  FluxStorage.write(SESSION_KEY, JSON.stringify(config))
  session = config
  emit({ account: { url: config.url, linkedAt: config.linkedAt } })
  start(config, true)
}

export const syncRuntime = {
  attach(adapter: NonNullable<typeof library>) {
    library = adapter
    if (session && !engine) start(session, false)
    return () => {
      if (library !== adapter) return
      library = undefined
      engine?.stop()
      engine = undefined
    }
  },
  record(kind: string, key: string | null, value: unknown) {
    if (key) engine?.record(kind, key, value)
  },
  async link(address: string) {
    cancelLink()
    const connection = new AbortController()
    activeLink = connection
    const { signal } = connection
    try {
      const url = normalizeBackendUrl(address)
      const client = new SyncClient({ baseUrl: url })
      const info = await client.info()
      if (signal.aborted) return
      if (info.protocol !== SYNC_PROTOCOL || !info.auth.includes('device')) {
        throw new Error('This server does not support Flux Sync account sign-in.')
      }
      const link = await client.startDeviceLink(Platform.OS === 'ios' ? 'Flux Beta on iPhone' : 'Flux Beta on Android')
      if (signal.aborted) return
      const approvalUrl = new URL(link.verificationUriComplete)
      if (approvalUrl.protocol !== 'https:' && approvalUrl.origin !== new URL(url).origin) {
        throw new Error('The sync sign-in link must use HTTPS.')
      }
      const expiresAt = Date.now() + link.expiresIn * 1000
      emit({ link: { userCode: link.userCode, verificationUri: link.verificationUri, verificationUriComplete: approvalUrl.href, expiresAt } })
      while (!signal.aborted && Date.now() < expiresAt) {
        await wait(Math.max(2, link.interval) * 1000, signal)
        if (signal.aborted || Date.now() >= expiresAt) break
        const granted = await client.pollDeviceLink(link.deviceCode).catch((error: unknown) => {
          if (error instanceof SyncHttpError && error.transient) return null
          throw error
        })
        if (signal.aborted) return
        if (!granted) continue
        if (!session || session.url !== url || session.deviceId !== granted.deviceId) {
          engine?.stop()
          engine = undefined
          FluxStorage.remove(STATE_KEY)
        }
        await saveSession({ url, token: granted.token, deviceId: granted.deviceId, linkedAt: Date.now() })
        return
      }
      if (!signal.aborted) throw new Error('The sign-in code expired. Try again.')
    } catch (error) {
      if (!signal.aborted) throw error
    } finally {
      if (activeLink === connection) cancelLink()
    }
  },
  cancelLink,
  syncNow() { return engine?.syncNow() },
  async resync() {
    const config = session
    if (!config) return
    await engine?.syncNow()
    if (session !== config) return
    engine?.stop()
    engine = undefined
    const saved = readJson<SyncEngineState | null>(STATE_KEY, null)
    if (saved) FluxStorage.write(STATE_KEY, JSON.stringify({ ...saved, cursor: null }))
    start(config, false)
  },
  async signOut(deleteCloudData = false) {
    cancelLink()
    const config = session
    if (!config) return
    const client = new SyncClient({ baseUrl: config.url, token: config.token, deviceId: config.deviceId })
    engine?.stop()
    engine = undefined
    try {
      if (deleteCloudData) await client.deleteAccountData()
      FluxStorage.remove(SESSION_KEY)
      FluxStorage.remove(STATE_KEY)
    } catch (error) {
      start(config, false)
      throw error
    }
    session = null
    emit({ account: null, status: stopped })
    if (!deleteCloudData) await client.signOut().catch(() => {})
  },
}

export function useSyncSnapshot() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => snapshot)
}
