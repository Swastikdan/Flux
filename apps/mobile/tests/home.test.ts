import { expect, mock, spyOn, test } from 'bun:test'

mock.module('app-fluxstorage', () => ({ FluxStorage: { read: () => '', write: () => {} } }))
mock.module('app-fluxlibrary', () => ({ FluxLibrary: class {} }))
mock.module('nitro-ui-core', () => ({ Platform: {} }))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageLoader: class {} }))
mock.module('@/local-library', () => ({ nativeLibrary: {} }))
mock.module('@/server/transport', () => ({ serverHeadersForUrl: () => undefined }))
mock.module('@/theme', () => ({ mixHex: () => '' }))

const { fetchOnlineHome } = await import('@/online')
const { getTitle } = await import('@/data/catalog')
const { heroArtwork, posterUrl } = await import('@/remote-image')

test('TMDB Home supplies four rails and registered titles with separate hero and card art', async () => {
  const movie = { id: 42, title: 'Example', poster_path: '/poster.jpg', backdrop_path: '/scene.jpg' }
  const tv = { id: 43, name: 'Series', poster_path: '/show.jpg' }
  const request = spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
    Response.json({ results: [String(url).includes('/tv/') ? tv : movie] }),
  )
  try {
    const home = await fetchOnlineHome('en-US', 'US')
    expect(home.rows.map((row) => row.key)).toEqual(['trending-day', 'popular', 'top-rated', 'airing-now'])
    const title = home.featured[0]!
    expect(getTitle(title.id)?.name).toBe('Example')
    expect(heroArtwork(title).url).toBe('https://image.tmdb.org/t/p/w1280/scene.jpg')
    expect(posterUrl(title.posterPath)).toBe('https://image.tmdb.org/t/p/w500/poster.jpg')
    expect(heroArtwork(home.rows[3]!.items[0]).isPoster).toBe(true)
    expect(heroArtwork({ ...title, source: 'local' }).isPoster).toBe(true)
  } finally {
    request.mockRestore()
  }
})
