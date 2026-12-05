import { validatedSkipMarkers, type SkipMarkers } from '@flux/media-core'
import type { MediaKind } from '@/data/catalog'
import { tmdbImdbId } from '@/online'
import { serverJson, type ServerSession } from '@/server/transport'
import { readJson, writeJson } from '@/storage'

const CACHE_KEY = 'flux.skip-markers.v1'
const WEEK = 7 * 24 * 60 * 60 * 1000

export async function loadSkipMarkers(kind: MediaKind, tmdbId: number, season: number, episode: number, server: ServerSession | null, fileId?: number) {
  if (server) {
    if (!fileId) return null
    const markers = await serverJson<{ enabled: boolean } & SkipMarkers>(server, `/api/skip-segments/${fileId}`)
    return markers.enabled ? validatedSkipMarkers(markers) : null
  }
  if (!tmdbId) return null
  const key = kind === 'movie' ? `movie:${tmdbId}` : `tv:${tmdbId}:${season}:${episode}`
  type Entry = { at: number; markers: SkipMarkers }
  const cached = readJson<Record<string, Entry>>(CACHE_KEY, {})[key]
  if (cached && Date.now() - cached.at < WEEK) return validatedSkipMarkers(cached.markers)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const imdb = await tmdbImdbId(kind === 'movie' ? 'movie' : 'tv', tmdbId)
    if (!imdb || !/^tt\d+$/.test(imdb)) return null
    const params = new URLSearchParams({ imdb_id: imdb })
    if (kind === 'movie') params.set('is_movie', 'true')
    else {
      params.set('season', String(season))
      params.set('episode', String(episode))
    }
    const response = await fetch(`https://api.introdb.app/segments?${params}`, { signal: controller.signal })
    if (!response.ok && response.status !== 404) throw new Error('IntroDB is unavailable.')
    const markers = validatedSkipMarkers(response.ok ? await response.json() : null)
    const cache = readJson<Record<string, Entry>>(CACHE_KEY, {})
    const retained = Object.entries(cache).sort(([, a], [, b]) => b.at - a.at).filter(([id]) => id !== key).slice(0, 399)
    writeJson(CACHE_KEY, { ...Object.fromEntries(retained), [key]: { at: Date.now(), markers } })
    return markers
  } catch {
    return cached ? validatedSkipMarkers(cached.markers) : null
  } finally {
    clearTimeout(timer)
  }
}
