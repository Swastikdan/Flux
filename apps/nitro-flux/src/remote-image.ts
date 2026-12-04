import { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { serverHeadersForUrl } from './server/transport'

const loaders = new Map<string, ImageLoader>()

export const TMDB_BASE = 'https://image.tmdb.org/t/p'

export function posterUrl(path: string, size = 'w500') {
  if (/^https?:\/\//i.test(path)) return path
  return `${TMDB_BASE}/${size}${path}`
}

export function imageLoader(url: string): ImageLoader {
  const cached = loaders.get(url)
  if (cached) return cached
  const headers = serverHeadersForUrl(url)
  const loader = new ImageLoader(async () => {
    const response = await fetch(url, {
      headers: headers ?? { Accept: 'image/jpeg,image/png,image/*' },
    })
    if (!response.ok) throw new Error(`Image request failed (${response.status})`)
    return response.arrayBuffer()
  })
  loaders.set(url, loader)
  return loader
}
