import { Platform } from 'nitro-ui-core'
import { nativeLibrary } from '@/local-library'
import { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { queryClient, queryKeys } from '@/query'
import { serverHeadersForUrl } from '@/server/transport'

type Artwork = {
  loader: ImageLoader
  load: () => Promise<ArrayBuffer>
  bytes: number
  ready: boolean
}

const artwork = new Map<string, Artwork>()
const MAX_ARTWORK = 128
const MAX_ARTWORK_BYTES = 48 * 1024 * 1024
let cachedBytes = 0

export const TMDB_BASE = 'https://image.tmdb.org/t/p'

let defaultPosterSize: 'w342' | 'w500' | 'w780' | 'original' = 'w500'

/** Applies Settings → Metadata → Poster image size. */
export function setPosterSize(size: 'w342' | 'w500' | 'w780' | 'original') {
  defaultPosterSize = size
}

export function posterUrl(path: string, size: string = defaultPosterSize) {
  if (/^https?:\/\//i.test(path)) {
    if (/^w\d+$/.test(size) && /\/api\/images\/\d+$/.test(path) && serverHeadersForUrl(path)) {
      return `${path}?w=${size.slice(1)}`
    }
    return path
  }
  return `${TMDB_BASE}/${size}${path}`
}

export function backdropUrl(path: string) {
  return posterUrl(path, 'w1280')
}

function ambientSourceUrl(pathOrUrl: string) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl
  return `${TMDB_BASE}/w185${pathOrUrl}`
}

function evictOverflow(protectedUrl: string) {
  while (artwork.size > MAX_ARTWORK || cachedBytes > MAX_ARTWORK_BYTES) {
    let evicted = false
    for (const [key, entry] of artwork) {
      if (key === protectedUrl) continue
      artwork.delete(key)
      cachedBytes = Math.max(0, cachedBytes - entry.bytes)
      queryClient.removeQueries({ queryKey: queryKeys.artwork(key), exact: true })
      evicted = true
      break
    }
    if (!evicted) break
  }
}

async function fetchArtworkBytes(url: string): Promise<ArrayBuffer> {
  const headers = serverHeadersForUrl(url)
  if (Platform.OS === 'ios' && headers) {
    const response = await fetch(url, { headers })
    if (!response.ok) throw new Error(`Image request failed (${response.status})`)
    return response.arrayBuffer()
  }
  return nativeLibrary().requestServerArtwork(url, headers?.Authorization.slice('Bearer '.length) ?? '')
}

function artworkFor(url: string): Artwork {
  const cached = artwork.get(url)
  if (cached) {
    artwork.delete(url)
    artwork.set(url, cached)
    return cached
  }

  let bytesPromise: Promise<ArrayBuffer> | undefined
  const entry: Artwork = {
    loader: null as unknown as ImageLoader,
    load: () => {
      const existingQuery = queryClient.getQueryData<ArrayBuffer>(queryKeys.artwork(url))
      if (existingQuery) {
        entry.ready = true
        return Promise.resolve(existingQuery)
      }
      if (bytesPromise) return bytesPromise
      bytesPromise = queryClient.fetchQuery({
        queryKey: queryKeys.artwork(url),
        queryFn: () => fetchArtworkBytes(url),
        staleTime: Infinity,
        gcTime: 15 * 60_000,
        retry: 1,
      }).then((buffer) => {
        entry.ready = true
        if (artwork.get(url) === entry && entry.bytes !== buffer.byteLength) {
          cachedBytes += buffer.byteLength - entry.bytes
          entry.bytes = buffer.byteLength
          evictOverflow(url)
        }
        return buffer
      }).catch((error) => {
        bytesPromise = undefined
        throw error
      })
      return bytesPromise
    },
    bytes: 0,
    ready: Boolean(queryClient.getQueryData<ArrayBuffer>(queryKeys.artwork(url))),
  }

  entry.loader = new ImageLoader(entry.load)
  artwork.set(url, entry)
  evictOverflow(url)
  return entry
}

export function imageLoader(url: string): ImageLoader {
  return artworkFor(url).loader
}

export function warmArtwork(url: string): Promise<ArrayBuffer> {
  return artworkFor(url).load()
}

export function isArtworkCached(url: string): boolean {
  return Boolean(artwork.get(url)?.ready || queryClient.getQueryData(queryKeys.artwork(url)))
}

export function mixHex(a: string, b: string, amountOfB: number): string {
  const parse = (hex: string) => {
    const value = parseInt(hex.replace('#', ''), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  }
  const [ar, ag, ab] = parse(a)
  const [br, bg, bb] = parse(b)
  const mix = (x: number, y: number) => Math.round(x * (1 - amountOfB) + y * amountOfB)
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)].map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

const ambientCache = new Map<string, string>()
const MAX_AMBIENT = 128

/** Average artwork color from a small thumbnail, used as the ambient background behind heroes. */
export async function artworkColor(pathOrUrl: string): Promise<string | null> {
  const sourceUrl = ambientSourceUrl(pathOrUrl)
  const cached = ambientCache.get(sourceUrl)
  if (cached) {
    ambientCache.delete(sourceUrl)
    ambientCache.set(sourceUrl, cached)
    return cached
  }
  try {
    const original = await imageLoader(sourceUrl).loadImage()
    const image = await original.resizeAsync(24, 24)
    const raw = await image.toRawPixelDataAsync()
    const bytes = new Uint8Array(raw.buffer)
    const format = raw.pixelFormat
    const step = format === 'RGB' || format === 'BGR' ? 3 : 4
    const channel = (index: number) => {
      if (format === 'RGBA' || format === 'RGB' || format === 'RGBX') return bytes[index]
      if (format === 'BGRA' || format === 'BGR' || format === 'BGRX') return bytes[index + 2]
      if (format === 'ARGB' || format === 'XRGB') return bytes[index + 1]
      if (format === 'ABGR' || format === 'XBGR') return bytes[index + 3]
      return bytes[index]
    }
    let r = 0
    let g = 0
    let b = 0
    let count = 0
    for (let index = 0; index + step <= bytes.length; index += step) {
      r += channel(index)
      g += channel(index + 1)
      b += channel(index + 2)
      count += 1
    }
    if (!count) return null
    const hex = `#${[r, g, b].map((value) => Math.round(value / count).toString(16).padStart(2, '0')).join('')}`
    ambientCache.set(sourceUrl, hex)
    if (ambientCache.size > MAX_AMBIENT) {
      const oldest = ambientCache.keys().next().value
      if (oldest) ambientCache.delete(oldest)
    }
    return hex
  } catch {
    return null
  }
}
