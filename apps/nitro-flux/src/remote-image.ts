import { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { serverHeadersForUrl } from './server/transport'

type Artwork = { loader: ImageLoader; loaded: Promise<boolean> }

const artwork = new Map<string, Artwork>()

export const TMDB_BASE = 'https://image.tmdb.org/t/p'

export function posterUrl(path: string, size = 'w500') {
  if (/^https?:\/\//i.test(path)) return path
  return `${TMDB_BASE}/${size}${path}`
}

function artworkFor(url: string): Artwork {
  const cached = artwork.get(url)
  if (cached) return cached
  let resolve: (ok: boolean) => void = () => {}
  const loaded = new Promise<boolean>((done) => { resolve = done })
  const headers = serverHeadersForUrl(url)
  const loader = new ImageLoader(async () => {
    try {
      const response = await fetch(url, {
        headers: headers ?? { Accept: 'image/jpeg,image/png,image/*' },
      })
      if (!response.ok) throw new Error(`Image request failed (${response.status})`)
      const bytes = await response.arrayBuffer()
      resolve(true)
      return bytes
    } catch (error) {
      resolve(false)
      throw error
    }
  })
  const entry = { loader, loaded }
  artwork.set(url, entry)
  return entry
}

export function imageLoader(url: string): ImageLoader {
  return artworkFor(url).loader
}

/** Resolves once the artwork bytes arrive; false when the request fails. */
export function artworkLoaded(url: string): Promise<boolean> {
  return artworkFor(url).loaded
}
