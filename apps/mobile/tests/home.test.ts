import { expect, mock, spyOn, test } from 'bun:test'

const openURL = mock(async (_url: string) => {})
const openDesktopURL = mock(async (_url: string) => true)
const isDesktopSupported = mock(() => false)
mock.module('app-fluxstorage', () => ({
  FluxStorage: { openWebURL: openURL, read: () => '', write: () => {} },
}))
mock.module('app-fluxlibrary', () => ({
  FluxLibrary: class {
    isOnline() {
      return true
    }
  },
}))
mock.module('nitro-ui-core', () => ({ Platform: {} }))
mock.module('nitro-ui-desktop', () => ({
  DesktopShell: { openUrl: openDesktopURL },
  isDesktopSupported,
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageLoader: class {} }))
mock.module('@/local-library', () => ({ nativeLibrary: {} }))
mock.module('@/server/transport', () => ({ serverHeadersForUrl: () => undefined }))
mock.module('@/theme', () => ({ mixHex: () => '' }))

const { fetchOnlineHome } = await import('@/online')
const { getTitle } = await import('@/data/catalog')
const { detailArtwork, heroArtwork, posterUrl } = await import('@/remote-image')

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
    const summary = { ...title, backdropPath: undefined }
    expect(detailArtwork(summary)).toEqual(detailArtwork(title))
    expect(detailArtwork(title).url).toBe(posterUrl(title.posterPath))
    expect(detailArtwork(title, true).path).toBe('/scene.jpg')
    expect(detailArtwork({ ...title, posterPath: '' }).path).toBe('/scene.jpg')
    expect(detailArtwork(summary, true).isPoster).toBe(true)
    expect(posterUrl(title.posterPath)).toBe('https://image.tmdb.org/t/p/w500/poster.jpg')
    expect(heroArtwork(home.rows[3]!.items[0]).isPoster).toBe(true)
    expect(heroArtwork({ ...title, source: 'local' }).isPoster).toBe(true)
  } finally {
    request.mockRestore()
  }
})

test('a detail response without a localized poster keeps the catalog poster', async () => {
  const { loadOnlineTitle, onlineId } = await import('@/online')
  const { registerOnlineTitle } = await import('@/data/catalog')
  const id = onlineId('movie', 78)
  const request = spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ id: 78, title: 'Example', poster_path: null, backdrop_path: '/new.jpg' }),
  )
  try {
    const title = await loadOnlineTitle(id)
    registerOnlineTitle({ ...title!, posterPath: '/catalog.jpg' })
    const updated = await loadOnlineTitle(id, true)
    expect(detailArtwork(updated).path).toBe('/catalog.jpg')
    expect(detailArtwork(updated, true).path).toBe('/new.jpg')
  } finally {
    request.mockRestore()
  }
})

test('the home trailer action opens the official trailer from the title details', async () => {
  const { openTrailer } = await import('@/trailer')
  const { loadOnlineTitle, onlineId } = await import('@/online')
  const request = spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      id: 52,
      title: 'Trailer example',
      poster_path: '/poster.jpg',
      videos: {
        results: [
          { site: 'YouTube', type: 'Trailer', key: 'abcdef12345' },
          { site: 'YouTube', type: 'Trailer', key: 'official123', official: true },
        ],
      },
    }),
  )
  try {
    const title = await loadOnlineTitle(onlineId('movie', 52))
    expect(title?.trailer).toBe('official123')
    await openTrailer(title!.trailer!)
    expect(openURL).toHaveBeenCalledWith('https://www.youtube.com/watch?v=official123')
  } finally {
    request.mockRestore()
  }
})

test('desktop trailers open through the system browser', async () => {
  const { openTrailer } = await import('@/trailer')
  isDesktopSupported.mockReturnValueOnce(true)
  openURL.mockClear()
  await openTrailer('desktop123')
  expect(openDesktopURL).toHaveBeenCalledWith('https://www.youtube.com/watch?v=desktop123')
  expect(openURL).not.toHaveBeenCalled()
})

test('Details requests all poster and backdrop languages without a three-image limit', async () => {
  const { loadOnlineArtwork, onlineId } = await import('@/online')
  const paths = ['/1.jpg', '/2.jpg', '/3.jpg', '/4.jpg']
  const request = spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      posters: [{ file_path: '/poster.jpg', width: 1000, height: 1500, aspect_ratio: 0.667 }],
      backdrops: paths.map((file_path) => ({ file_path })),
    }),
  )
  try {
    expect(await loadOnlineArtwork(onlineId('tv', 53))).toEqual({
      ratios: { '/poster.jpg': 2 / 3 },
      posters: ['/poster.jpg'],
      backdrops: paths,
    })
    expect(request.mock.calls[0]?.[0]).toBe('https://api.themoviedb.org/3/tv/53/images')
  } finally {
    request.mockRestore()
  }
})
