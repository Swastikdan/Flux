import { expect, mock, spyOn, test } from 'bun:test'

const openURL = mock(async (_url: string) => {})
const openDesktopURL = mock(async (_url: string) => true)
const openPreview = mock((_html: string, _options: string, onEvent: (event: string) => void) => onEvent('closed'))
const isDesktopSupported = mock(() => false)
mock.module('app-fluxstorage', () => ({
  FluxStorage: { openWebURL: openURL, openPreview, read: () => '', write: () => {} },
}))
mock.module('app-fluxlibrary', () => ({
  FluxLibrary: class {
    isOnline() {
      return true
    }
  },
}))
mock.module('nitro-ui-core', () => ({ Platform: { OS: 'macos' } }))
mock.module('nitro-ui-desktop', () => ({
  DesktopShell: { openUrl: openDesktopURL },
  isDesktopSupported,
}))
mock.module('nitro-ui-renderer/hybrids', () => ({ ImageLoader: class {} }))
mock.module('@/desktop', () => ({ desktop: false, tv: false }))
mock.module('@/local-library', () => ({ nativeLibrary: {} }))
mock.module('@/theme', () => ({ mixHex: () => '' }))

const { fetchOnlineHome } = await import('@/online')
const { getTitle } = await import('@/data/catalog')
const { setServerSession } = await import('@/server/session')
const { detailArtwork, fetchArtwork, heroArtwork, posterUrl } = await import('@/remote-image')

test('Mac loads artwork from the paired HTTP server with its bearer token', async () => {
  const address = 'http://192.168.1.10:8080'
  setServerSession({
    address,
    token: 'test-token',
    serverId: 'test-server',
    user: { id: 1, username: 'test', role: 'admin' },
    device: { id: 'mac', name: 'Mac' },
    connectedAt: 0,
  })
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  const request = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(bytes))
  try {
    const url = posterUrl(address + '/api/images/42', 'w500')
    expect(new Uint8Array(await fetchArtwork(url))).toEqual(bytes)
    expect(request).toHaveBeenCalledWith(address + '/api/images/42?w=500', {
      headers: { Authorization: 'Bearer test-token' },
    })
    expect(posterUrl('https://example.com/api/images/42')).toBe('https://example.com/api/images/42')
  } finally {
    request.mockRestore()
    setServerSession(null)
  }
})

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

test('desktop trailers play inside the app', async () => {
  const { openTrailer } = await import('@/trailer')
  isDesktopSupported.mockReturnValueOnce(true)
  openURL.mockClear()
  await openTrailer('desktop123')
  expect(openPreview.mock.calls[0]?.[0]).toContain('src="https://www.youtube-nocookie.com/embed/desktop123?')
  isDesktopSupported.mockReturnValueOnce(true)
  await expect(openTrailer('"><script>')).rejects.toThrow()
  expect(openURL).not.toHaveBeenCalled()
  expect(openDesktopURL).not.toHaveBeenCalled()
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

test('hero, details and imperative loads share one fetch and scope ratings by region', async () => {
  const { onlineTitleQuery, loadOnlineTitle, onlineId, setMetadataPreferences } = await import('@/online')
  const { queryClient } = await import('@/query')
  const id = onlineId('movie', 117)
  const request = spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      id: 117,
      title: 'Fixture',
      release_dates: { results: [
        { iso_3166_1: 'US', release_dates: [{ certification: 'PG' }] },
        { iso_3166_1: 'IN', release_dates: [{ certification: 'U' }] },
      ] },
    }),
  )
  try {
    setMetadataPreferences('en-US', 'US', 'US')
    const hero = onlineTitleQuery(id)
    const [first, second] = await Promise.all([queryClient.fetchQuery(hero), loadOnlineTitle(id)])
    expect(first?.certification).toBe('PG')
    expect(first).toEqual(second)
    expect(await loadOnlineTitle(id)).toEqual(first)
    setMetadataPreferences('en-US', 'US', 'IN')
    expect(onlineTitleQuery(id).queryKey).not.toEqual(hero.queryKey)
    expect((await loadOnlineTitle(id))?.certification).toBe('U')
    expect(request).toHaveBeenCalledTimes(1)
    expect(queryClient.getQueryData(hero.queryKey)?.certification).toBe('PG')
  } finally {
    setMetadataPreferences('en-US', 'US', 'US')
    request.mockRestore()
  }
})
