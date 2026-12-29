import { Platform } from 'nitro-ui-core'
import { useEffect, useRef } from 'react'
import { getTitle, nextLibraryEpisode } from '@/data/catalog'
import { labEnabled } from '@/labs'
import { nativeLibrary } from '@/local-library'
import { parseOfflineKey } from '@/offline-downloads'
import { loadServerDetail } from '@/server/catalog'
import { queueServerDownload } from '@/server/downloads'
import { getServerSession } from '@/server/session'
import { useApp, usePlaybackProgress } from '@/state'
import { isForeground } from '@/storage'

// Match the exact native transfer. A manually replaced file must never be removed.
const automatic = new Map<string, { id: string; season: number; episode: number; run: string }>()
const inFlightChecks = new Set<string>()
const lastCheckedByKey = new Map<string, number>()
const RECHECK_INTERVAL_MS = 60_000

export function useSmartDownloads(active: boolean) {
  const {
    serverSession,
    offlineDownloads,
    offlineDownloadsLoaded,
    refreshDownloads,
    cancelDownload,
    isFamilyAllowed,
    isHidden,
    libraryTitles,
  } = useApp()
  const { progress, isEpisodeWatched } = usePlaybackProgress()
  const downloads = useRef(offlineDownloads)
  useEffect(() => {
    downloads.current = offlineDownloads
  }, [offlineDownloads])
  const candidateId = Object.keys(progress)
    .reverse()
    .find((key) => progress[key]?.episode && progress[key]!.position > 0 && getTitle(key)?.server)
  const candidateEntry = candidateId ? progress[candidateId] : undefined
  const eligibilityKey =
    active &&
    Platform.OS === 'android' &&
    serverSession &&
    offlineDownloadsLoaded &&
    candidateId &&
    candidateEntry?.season &&
    candidateEntry.episode
      ? [
          serverSession.serverId,
          serverSession.user.id,
          candidateId,
          candidateEntry.season,
          candidateEntry.episode,
          isHidden(candidateId) ? 1 : 0,
        ].join(':')
      : ''

  useEffect(() => {
    if (!active || Platform.OS !== 'android' || !serverSession || !offlineDownloadsLoaded) return
    let cancelled = false
    for (const file of offlineDownloads) {
      const managed = automatic.get(file.key)
      const owner = parseOfflineKey(file.key)
      if (
        !managed ||
        file.run !== managed.run ||
        file.status !== 'completed' ||
        owner?.serverId !== serverSession.serverId ||
        owner.userId !== serverSession.user.id
      )
        continue
      if (isEpisodeWatched(managed.id, managed.season, managed.episode)) {
        void cancelDownload(file.key).then(() => {
          if (!cancelled) automatic.delete(file.key)
        })
        break
      }
    }
    return () => {
      cancelled = true
    }
  }, [
    active,
    cancelDownload,
    isEpisodeWatched,
    offlineDownloads,
    offlineDownloadsLoaded,
    serverSession,
  ])

  useEffect(() => {
    if (!eligibilityKey || !serverSession || !candidateId || !candidateEntry) return
    let live = true
    const valid = () =>
      live && isForeground() && labEnabled('downloads') && getServerSession() === serverSession


    async function run() {
      if (!candidateId || !serverSession || !valid() || !nativeLibrary().isWifi()) return
      if (inFlightChecks.has(eligibilityKey)) return
      const lastAt = lastCheckedByKey.get(eligibilityKey) ?? 0
      if (Date.now() - lastAt < RECHECK_INTERVAL_MS) return
      const title = libraryTitles.find((item) => item.id === candidateId)
      if (
        !title?.server ||
        !candidateEntry?.season ||
        !candidateEntry.episode ||
        candidateEntry.position <= 0 ||
        isHidden(candidateId) ||
        !isFamilyAllowed(title)
      )
        return
      inFlightChecks.add(eligibilityKey)
      const now = Date.now()
      for (const [key, at] of lastCheckedByKey) {
        if (now - at >= RECHECK_INTERVAL_MS) lastCheckedByKey.delete(key)
      }
      lastCheckedByKey.set(eligibilityKey, now)
      try {
        const detail = await loadServerDetail(serverSession, title)
        const next = nextLibraryEpisode(detail, candidateEntry.season, candidateEntry.episode)
        if (
          !valid() ||
          !next?.fileId ||
          next.serverWatch?.played ||
          isEpisodeWatched(candidateId, next.season, next.episode)
        )
          return
        const key = JSON.stringify([serverSession.serverId, serverSession.user.id, next.fileId])
        if (
          downloads.current.some((file) => file.key === key) ||
          automatic.has(key) ||
          !nativeLibrary().isWifi() ||
          isHidden(candidateId) ||
          !isFamilyAllowed(title)
        ) return
        const { season, episode } = next
        const transfer = await queueServerDownload(
          serverSession,
          next.fileId,
          `${title.name} · S${season} E${episode}`,
          title.certification,
          { titleId: candidateId, kind: 'series', tmdbId: title.tmdbId, season, episode },
          { stillActive: valid },
        )
        if (transfer) automatic.set(key, { id: candidateId, season, episode, run: transfer })
        await refreshDownloads()
      } finally {
        inFlightChecks.delete(eligibilityKey)
      }
    }

    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        await run()
      } catch {
        /* Offline or server unavailable. Retry next cycle. */
      }
      if (live) timer = setTimeout(tick, RECHECK_INTERVAL_MS)
    }
    void tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [eligibilityKey, serverSession, libraryTitles, isFamilyAllowed, isHidden, isEpisodeWatched, refreshDownloads])
}
