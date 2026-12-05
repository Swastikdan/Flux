import { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { serverHeadersForUrl } from './server/transport'

type Artwork = { loader: ImageLoader; load: () => Promise<ArrayBuffer> }
const artwork = new Map<string, Artwork>()
const MAX_ARTWORK = 96

export const TMDB_BASE = 'https://image.tmdb.org/t/p'

let defaultPosterSize = 'w500'

/** Applies Settings → Metadata & markers → Poster image size. */
export function setPosterSize(size: 'w342' | 'w500' | 'w780' | 'original') {
  defaultPosterSize = size
}

export function posterUrl(path: string, size = defaultPosterSize) {
  if (/^https?:\/\//i.test(path)) return path
  return `${TMDB_BASE}/${size}${path}`
}

function artworkFor(url: string): Artwork {
  const cached = artwork.get(url)
  if (cached) {
    artwork.delete(url)
    artwork.set(url, cached)
    return cached
  }

  const headers = serverHeadersForUrl(url)
  let bytes: Promise<ArrayBuffer> | undefined
  const load = () => bytes ??= (async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const response = await fetch(url, {
        headers: headers ?? { Accept: 'image/jpeg,image/png,image/*' },
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`Image request failed (${response.status})`)
      return await response.arrayBuffer()
    } catch (error) {
      bytes = undefined
      throw error
    } finally {
      clearTimeout(timeout)
    }
  })()

  const entry = { loader: new ImageLoader(load), load }
  artwork.set(url, entry)
  if (artwork.size > MAX_ARTWORK) {
    const oldest = artwork.keys().next().value
    if (oldest) artwork.delete(oldest)
  }
  return entry
}

export function imageLoader(url: string): ImageLoader {
  return artworkFor(url).loader
}

export function warmArtwork(url: string): Promise<ArrayBuffer> {
  return artworkFor(url).load()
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

/** Average artwork color, used as the ambient background behind heroes. */
export async function artworkColor(url: string): Promise<string | null> {
  const cached = ambientCache.get(url)
  if (cached) return cached
  try {
    const original = await imageLoader(url).loadImage()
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
    ambientCache.set(url, hex)
    return hex
  } catch {
    return null
  }
}
