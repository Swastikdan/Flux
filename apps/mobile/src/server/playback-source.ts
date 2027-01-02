import type { Trickplay } from '@flux/api-client/contracts/playback'
import { parseDirectVideoUrl } from '@/direct-video'

type DirectSource = { kind: 'local' | 'original' | 'prepared' | 'direct'; url: string }
type LiveSource = { kind: 'live'; url: string; quality?: string }

export type PlaybackSource = (DirectSource | LiveSource) & {
  headers: Record<string, string>
  startAt: number
}

// Open the file while checking the server. Only the initial seek and unpause
// depend on the checkpoint, and a late reply must never move an active player.
export function localPlayback(
  url: string,
  startAt: number,
  watch?: Promise<{ position: number; duration: number; played: boolean } | null>,
): PlaybackSource & { resume?: Promise<number> } {
  const source = { kind: 'local' as const, url, startAt, headers: {} }
  if (!watch) return source
  const resume = new Promise<number>((resolve) => {
    const timer = setTimeout(() => resolve(startAt), 2_000)
    watch.then(
      (checkpoint) => {
        clearTimeout(timer)
        if (!checkpoint || !(checkpoint.duration > 0)) return resolve(startAt)
        resolve(checkpoint.played ? 0 : Math.min(checkpoint.duration, checkpoint.position))
      },
      () => {
        clearTimeout(timer)
        resolve(startAt)
      },
    )
  })
  return { ...source, resume }
}

export function mobileFallbackQuality(qualities: readonly string[]) {
  return ['720', '480', '360'].find((quality) => qualities.includes(quality))
}

/**
 * The server keeps video it already converted, with a place to join every two
 * seconds. Starting on one reuses that video instead of converting it again.
 */
export function sharedStart(kind: PlaybackSource['kind'], seconds: number) {
  return kind === 'live' ? Math.floor(seconds / 2) * 2 : seconds
}

export function playbackRequest(source: PlaybackSource) {
  if (source.kind === 'local' && !/^(?:file:\/|content:\/\/|\/(?!\/))/i.test(source.url)) {
    throw new Error('Expected a device file.')
  }
  if (source.kind === 'direct') {
    const valid = parseDirectVideoUrl(source.url, true)
    if (!valid) throw new Error('Expected a valid video URL.')
    return { url: valid, startAt: source.startAt }
  }
  if (source.kind !== 'live') return { url: source.url, startAt: source.startAt }
  const params = [
    source.quality && `quality=${source.quality}`,
    source.startAt > 0 && `start=${source.startAt.toFixed(3)}`,
  ].filter(Boolean)
  return { url: params.length ? `${source.url}?${params.join('&')}` : source.url, startAt: 0 }
}

export function playbackClock(
  source: PlaybackSource,
  position: number,
  nativeDuration: number,
  fullDuration: number,
) {
  if (source.kind !== 'live') return { position, duration: nativeDuration || fullDuration }
  return {
    position:
      fullDuration > 0
        ? Math.min(fullDuration, source.startAt + position)
        : source.startAt + position,
    duration: fullDuration,
  }
}

export function trickplayFrame(track: Trickplay | undefined, seconds: number) {
  if (!track?.ready || !track.sprites?.length || !(track.interval > 0) || !(seconds >= 0)) return
  const columns = track.columns ?? 10
  const rows = track.rows ?? 10
  const perSheet = track.framesPerSheet ?? columns * rows
  const count = Math.min(track.frameCount ?? Infinity, track.sprites.length * perSheet)
  if (!(columns > 0 && rows > 0 && perSheet > 0 && count > 0 && track.width > 0 && track.height > 0)) return
  const index = Math.min(count - 1, Math.floor(seconds / track.interval))
  const cell = index % perSheet
  return {
    url: track.sprites[Math.floor(index / perSheet)],
    columns,
    rows,
    column: cell % columns,
    row: Math.floor(cell / columns),
    aspectRatio: track.width / track.height,
  }
}
