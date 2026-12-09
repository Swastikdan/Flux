import { afterEach, expect, mock, test } from 'bun:test'
import { runInNewContext } from 'node:vm'

mock.module('app-fluxlibrary', () => ({ FluxLibrary: class {} }))
mock.module('app-fluxstorage', () => ({
  FluxStorage: { read: () => '', write: () => {} },
}))

const { fetchOnlineHome, searchOnline } = await import('@/online')
const { mergeHybridEpisodes, mergeHybridSeasons } = await import('@/data/catalog')
const { cnoPlayerHtml, cnoWatchUrl, parseCnoProgress } = await import('@/cno-player')
const { queryClient } = await import('@/query')
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  queryClient.clear()
})

test('Home refresh removes an emptied shelf and retains a shelf whose request failed', async () => {
  const language = 'en-US'
  const region = 'US'
  const title = { id: 42, title: 'Fixture', poster_path: '/poster.jpg' }
  globalThis.fetch = mock(async () => Response.json({ results: [title] })) as typeof fetch
  const initial = await fetchOnlineHome(language, region)
  expect(initial.featured.map((item) => item.name)).toEqual(['Fixture'])
  expect(initial.rows.some((row) => row.key === 'airing-now')).toBe(true)

  globalThis.fetch = mock(async (url) => {
    if (String(url).includes('/tv/on_the_air')) return Response.json({})
    return Response.json({ results: [] })
  }) as typeof fetch
  const refreshed = await fetchOnlineHome(language, region)
  expect(refreshed.featured).toEqual([])
  expect(refreshed.rows.map((row) => row.key)).toEqual(['airing-now'])
  expect(refreshed.rows[0]?.items.map((item) => item.name)).toEqual(['Fixture'])
})

test('a superseded search aborts the transport', async () => {
  const controller = new AbortController()
  const transportAborted = mock(() => {})
  globalThis.fetch = mock((_url, options) => new Promise<Response>((_, reject) => {
    const signal = options?.signal
    signal?.addEventListener('abort', () => {
      transportAborted()
      reject(signal.reason)
    }, { once: true })
  })) as typeof fetch
  const search = searchOnline('superseded', undefined, controller.signal)
  controller.abort()
  await expect(search).rejects.toThrow('Request cancelled.')
  expect(transportAborted).toHaveBeenCalledTimes(1)
})

test('hybrid merging keeps offline episodes and reveals remaining online seasons and episodes', () => {
  const seasons = mergeHybridSeasons(
    [{ number: 1, episodes: 3, year: 2024 }],
    [{ number: 1, episodes: 20, year: 2024 }, { number: 2, episodes: 16, year: 2025 }],
  )
  expect(seasons).toEqual([
    { number: 1, episodes: 20, year: 2024 },
    { number: 2, episodes: 16, year: 2025 },
  ])

  const localEpisodes = [1, 2, 3].map((ep) => ({
    id: `local-s1e${ep}`,
    titleId: 'local-series-1',
    season: 1,
    episode: ep,
    name: `Episode ${ep}`,
    overview: '',
    runtime: 0,
    stillPath: '',
    filePath: `content://ep-${ep}.mkv`,
  }))
  const onlineEpisodes = Array.from({ length: 20 }, (_, i) => {
    const ep = i + 1
    return {
      id: `online-s1e${ep}`,
      titleId: 'online-tv-1',
      season: 1,
      episode: ep,
      name: `Remote ${ep}`,
      overview: `Plot ${ep}`,
      runtime: 42,
      stillPath: `/still-${ep}.jpg`,
    }
  })

  const merged = mergeHybridEpisodes(localEpisodes, onlineEpisodes)
  expect(merged).toHaveLength(20)
  expect(merged[0]?.filePath).toBe('content://ep-1.mkv')
  expect(merged[0]?.name).toBe('Remote 1')
  expect(merged[3]?.id).toBe('online-s1e4')
  expect(merged[3]?.filePath).toBeUndefined()
  expect(merged[19]?.episode).toBe(20)
})

test('online playback frames CNO movie and episode watch URLs', () => {
  const movie = cnoWatchUrl({ kind: 'movie', tmdbId: 1654313, title: 'Unanswered Butterfly' })
  const episode = cnoWatchUrl({ kind: 'tv', tmdbId: 64840, title: 'Signal', season: 1, episode: 1, position: 90.5 })
  expect(movie).toBe('https://beta.cno.to/watch/1654313-unanswered-butterfly')
  expect(episode).toBe('https://beta.cno.to/watch/show/64840-signal/1/1?t=90')
  expect(cnoPlayerHtml(episode, true)).toContain(`src="${episode}"`)
  expect(cnoPlayerHtml(movie, false)).toContain("autoplay 'none'")
})

test('CNO progress follows episode navigation within the selected show', () => {
  const identity = { kind: 'tv', tmdbId: 64840 } as const
  const progress = { position: 120, duration: 3000, event: 'pause' }
  expect(parseCnoProgress(JSON.stringify({ ...progress, path: '/watch/show/64840-signal/1/2' }), identity))
    .toEqual({ ...progress, season: 1, episode: 2 })
  expect(parseCnoProgress(JSON.stringify({ ...progress, path: '/watch/show/1-other/1/2' }), identity)).toBeNull()
  expect(parseCnoProgress('frame-loaded', identity)).toBeNull()
})

test('CNO forwards progress from its nested player frame', () => {
  const url = 'https://beta.cno.to/watch/show/64840-signal/1/1'
  const emit = mock(() => {})
  const shell = new EventTarget()
  const player = {}
  const page = {
    location: new URL(url),
    addEventListener() {},
    defaultView: new EventTarget(),
    querySelector: () => ({ contentWindow: player }),
  }
  Object.assign(page.defaultView, { document: page })
  const script = cnoPlayerHtml(url, true).match(/<script>([\s\S]+)<\/script>/)?.[1] ?? ''
  runInNewContext(script, {
    URL,
    document: shell,
    window: { addEventListener() {}, webkit: { messageHandlers: { fluxPlayback: { postMessage: emit } } } },
  })
  const load = new Event('load')
  Object.defineProperty(load, 'target', { value: { id: 'player', src: url, contentDocument: page } })
  shell.dispatchEvent(load)

  const data = { type: 'PLAYER_EVENT', data: { currentTime: 6, duration: 4575, event: 'timeupdate' } }
  for (const source of [{}, player]) {
    const message = new Event('message')
    Object.assign(message, { data, source })
    page.defaultView.dispatchEvent(message)
  }
  expect(emit.mock.calls).toEqual([
    ['frame-loaded'],
    [JSON.stringify({ path: page.location.pathname, position: 6, duration: 4575, event: 'timeupdate' })],
  ])
})
