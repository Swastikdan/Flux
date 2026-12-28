import { downloadPath } from '@flux/api-client/contracts/connection'
import { nativeLibrary } from '@/local-library'
import { rememberOfflineMeta, type OfflineTargetMeta } from '@/offline-downloads'
import { serverJson, serverMediaUrl, type ServerSession } from '@/server/transport'

export type OfflineDownload = {
  run?: string
  key: string
  name: string
  certification: string
  status: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed'
  bytes?: number
  total?: number
  uri?: string
  error?: string
}

export async function queueServerDownload(
  session: ServerSession,
  fileId: number,
  name: string,
  certification: string,
  meta?: Omit<OfflineTargetMeta, 'fileId'>,
  automatic?: { stillActive: () => boolean },
) {
  if (!Number.isSafeInteger(fileId) || fileId < 1)
    throw new Error('This video is unavailable to download.')
  const path = downloadPath(fileId)
  const { filename } = await serverJson<{ filename: string }>(session, `${path}/info`)
  const key = JSON.stringify([session.serverId, session.user.id, fileId])
  if (automatic && !automatic.stillActive()) return ''
  const run = await nativeLibrary().queueDownload(
    key,
    serverMediaUrl(session, path),
    session.token,
    name,
    filename,
    certification,
    Boolean(automatic),
  )
  if (meta && (!automatic || run)) rememberOfflineMeta(key, { ...meta, fileId })
  return run
}
