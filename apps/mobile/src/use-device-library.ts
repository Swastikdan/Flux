import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type DeviceFile, organizeVideos } from '@/device-library'
import { useLabEnabled } from '@/labs'
import { type parseLibraryBackup, restoreLibraryMatches } from '@/library-backup'
import {
  type LibraryRoot,
  type LocalMatch,
  matchScannedRoots,
  mergeScannedMatches,
  nativeLibrary,
} from '@/local-library'

type Backup = ReturnType<typeof parseLibraryBackup>
type Snapshot = Awaited<ReturnType<typeof organizeVideos>>
const emptyRoots: LibraryRoot[] = []
const emptyVideos: DeviceFile[] = []

export function useDeviceLibrary(
  manual: LibraryRoot[],
  active: boolean,
  metadata: boolean,
  matches: Record<string, LocalMatch>,
  setMatches: Dispatch<SetStateAction<Record<string, LocalMatch>>>,
) {
  const discover = useLabEnabled('discovery')
  const clips = useLabEnabled('clips')
  const backupEnabled = useLabEnabled('backup')
  const [backup, setBackup] = useState<Backup>()
  const [status, setStatus] = useState('')
  const enabled = discover || clips
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const previous = useRef<{ token: string; manual: LibraryRoot[]; snapshot: Snapshot } | undefined>(
    undefined,
  )
  const generation = useRef(0)
  const saved = useRef(matches)
  saved.current = matches
  const refresh = useCallback(async () => {
    if (!enabled) return
    const id = ++generation.current
    const old = previous.current
    try {
      const response: { token: string; files?: DeviceFile[]; access: string } = JSON.parse(
        await nativeLibrary().deviceVideos(old?.manual === manual ? old.token : ''),
      )
      if (generation.current !== id) return
      if (response.access === 'denied') {
        previous.current = undefined
        setSnapshot(undefined)
        setStatus('Video access is off. Tap to allow access.')
        return
      }
      setStatus(response.access === 'partial' ? 'Selected videos only. Tap to change access.' : '')
      if (!response.files) return
      const next = await organizeVideos(response.files, manual, old?.snapshot.cache ?? new Map())
      if (generation.current !== id) return
      previous.current = { token: response.token, manual, snapshot: next }
      setSnapshot(next)
    } catch {
      if (generation.current !== id) return
      previous.current = undefined
      setSnapshot(undefined)
      setStatus('Could not read videos. Tap to retry.')
    }
  }, [manual, enabled])
  useEffect(() => {
    if (!enabled) {
      previous.current = undefined
      setSnapshot(undefined)
      setStatus('')
    } else if (active) void refresh()
    return () => {
      generation.current++
    }
  }, [active, enabled, refresh])
  const roots = discover && snapshot ? snapshot.roots : emptyRoots
  const catalog = useMemo(() => (roots.length ? [...manual, ...roots] : manual), [manual, roots])
  useEffect(() => {
    if (!backupEnabled) setBackup(undefined)
  }, [backupEnabled])
  useEffect(() => {
    if (!roots.length || !active) return
    const restored = backupEnabled && backup ? restoreLibraryMatches(backup, roots) : {}
    if (Object.keys(restored).length) setMatches((current) => ({ ...restored, ...current }))
    if (!metadata) return
    let live = true
    const timer = setTimeout(() => {
      void matchScannedRoots(roots, { ...restored, ...saved.current }, () => live)
        .then((found) => {
          if (live) setMatches((current) => mergeScannedMatches(current, found))
        })
        .catch(() => {})
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [active, roots, metadata, backup, backupEnabled, setMatches])
  return useMemo(
    () => ({
      catalog,
      refresh,
      status,
      backup,
      setBackup,
      videos: clips && snapshot ? snapshot.other : emptyVideos,
    }),
    [catalog, refresh, status, backup, clips, snapshot],
  )
}
