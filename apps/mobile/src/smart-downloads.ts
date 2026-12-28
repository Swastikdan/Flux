import { Platform } from 'nitro-ui-core'
import { useEffect } from 'react'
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
  useEffect(() => {
    if (!active || Platform.OS !== 'android' || !serverSession || !offlineDownloadsLoaded) return
    let live = true
    const valid = () =>
      live && isForeground() && labEnabled('downloads') && getServerSession() === serverSession
    async function run() {
      if (!serverSession || !valid()) return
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
          await cancelDownload(file.key)
          automatic.delete(file.key)
          return
        }
      }
      if (!nativeLibrary().isWifi()) return
      const id = Object.keys(progress)
        .reverse()
        .find((key) => progress[key]?.episode && getTitle(key)?.server)
      const title = id ? libraryTitles.find((item) => item.id === id) : undefined
      const entry = id ? progress[id] : undefined
      if (
        !id ||
        !title?.server ||
        !entry?.season ||
        !entry.episode ||
        entry.position <= 0 ||
        isHidden(id) ||
        !isFamilyAllowed(title)
      )
        return
      const detail = await loadServerDetail(serverSession, title)
      const next = nextLibraryEpisode(detail, entry.season, entry.episode)
      if (
        !valid() ||
        !next?.fileId ||
        next.serverWatch?.played ||
        isEpisodeWatched(id, next.season, next.episode)
      )
        return
      const key = JSON.stringify([serverSession.serverId, serverSession.user.id, next.fileId])
      if (offlineDownloads.some((file) => file.key === key) || automatic.has(key)) return
      const { season, episode } = next
      const transfer = await queueServerDownload(
        serverSession,
        next.fileId,
        `${title.name} · S${season} E${episode}`,
        title.certification,
        { titleId: id, kind: 'series', tmdbId: title.tmdbId, season, episode },
        { stillActive: valid },
      )
      if (transfer) automatic.set(key, { id, season, episode, run: transfer })
      await refreshDownloads()
    }
    // Recheck when returning to Home and when Wi-Fi becomes available.
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      try {
        await run()
      } catch {
        /* Offline or server unavailable. Retry next cycle. */
      }
      if (live) timer = setTimeout(tick, 60_000)
    }
    void tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    active,
    serverSession,
    offlineDownloads,
    offlineDownloadsLoaded,
    refreshDownloads,
    cancelDownload,
    isFamilyAllowed,
    isHidden,
    libraryTitles,
    progress,
    isEpisodeWatched,
  ])
}
