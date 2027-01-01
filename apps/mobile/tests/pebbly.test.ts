import { afterEach, expect, mock, test } from 'bun:test'

mock.module('nitro-ui-core', () => ({ Platform: { OS: 'android' } }))
mock.module('nitro-ui-desktop', () => ({ isMacOS: () => false }))

const { PEBBLY_URL, queuePebblyEdit, pebblyPlaybackStatus, pollPebblyLink, startPebblyLink } =
  await import('@/pebbly')
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('startPebblyLink honors server expiresAt and expiresIn', async () => {
  const expectedExpiry = Date.now() + 120_000
  globalThis.fetch = mock(async () =>
    Response.json({
      deviceCode: 'dev_12345678901234567890',
      userCode: 'ABCD-EFGH',
      verificationUrl: `${PEBBLY_URL}/connect-flux`,
      expiresAt: expectedExpiry,
      interval: 3,
    }),
  ) as unknown as typeof fetch

  const challenge = await startPebblyLink(PEBBLY_URL)
  expect(challenge.expiresAt).toBe(expectedExpiry)
  expect(challenge.interval).toBe(3)
})

test('pollPebblyLink treats expired status and 404/410 responses as expired_token', async () => {
  const responses = [
    Response.json({ status: 'expired', error: 'Code expired.' }),
    Response.json({ error: 'Gone' }, { status: 410 }),
    new Response(null, { status: 404 }),
    Response.json({ error: 'waiting' }, { status: 428 }),
    Response.json({ status: 'approved', token: 'flux_secret_token' }),
  ]
  globalThis.fetch = mock(async () => responses.shift()!) as unknown as typeof fetch

  expect(await pollPebblyLink(PEBBLY_URL, 'code1')).toEqual({
    status: 'expired_token',
    error: 'Code expired.',
  })
  expect(await pollPebblyLink(PEBBLY_URL, 'code2')).toEqual({
    status: 'expired_token',
    error: 'Gone',
  })
  expect(await pollPebblyLink(PEBBLY_URL, 'code3')).toEqual({
    status: 'expired_token',
    error: 'The linking code expired. Request a new code.',
  })
  expect(await pollPebblyLink(PEBBLY_URL, 'code4')).toEqual({
    status: 'authorization_pending',
  })
  expect(await pollPebblyLink(PEBBLY_URL, 'code5')).toEqual({
    status: 'approved',
    token: 'flux_secret_token',
  })
})

test('playback enrolls new titles and respects removals and unchanged status', () => {
  expect(pebblyPlaybackStatus(undefined, false, false)).toBeNull()
  expect(pebblyPlaybackStatus(undefined, true, false)).toBe('watching')
  expect(pebblyPlaybackStatus(undefined, false, true)).toBe('done')
  const watching = { inWatchlist: true, progressStatus: 'watching' } as const
  expect(pebblyPlaybackStatus(watching, true, false)).toBeNull()
  expect(pebblyPlaybackStatus(watching, true, true)).toBe('done')
  expect(pebblyPlaybackStatus({ ...watching, inWatchlist: false }, true, true)).toBeNull()
})

test('queued status and playback edits preserve reaction edits by media identity', () => {
  const movie = { mediaType: 'movie' as const, tmdbId: 42, inWatchlist: true }
  const tv = { ...movie, mediaType: 'tv' as const }
  for (const reaction of ['liked', null]) {
    const queued = queuePebblyEdit([tv, { ...movie, reaction }], {
      ...movie,
      progressStatus: 'done',
    })
    expect(queued).toEqual([tv, { ...movie, progressStatus: 'done', reaction }])
    expect(queuePebblyEdit(queued, { ...movie, inWatchlist: false })).toEqual([
      tv,
      { ...movie, inWatchlist: false },
    ])
  }
})

test('cached watchlist remains visible until replaced, with local edits overlaid', async () => {
  const { pebblyWatchlistView } = await import('@/pebbly')
  const cached = {
    tmdbId: 5,
    mediaType: 'tv' as const,
    inWatchlist: true,
    progressStatus: 'watch-later' as const,
    title: 'Show',
    image: '/poster.jpg',
    rating: 7,
    releaseDate: null,
    overview: null,
    reaction: 'liked',
    updatedAt: 100,
  }
  const pending = [
    { tmdbId: 5, mediaType: 'tv' as const, inWatchlist: true, progressStatus: 'watching' as const },
  ]
  const initial = pebblyWatchlistView(true, [cached], pending)
  expect(initial.get('tv:5')).toMatchObject({
    title: 'Show',
    image: '/poster.jpg',
    reaction: 'liked',
    progressStatus: 'watching',
  })
  const refreshed = pebblyWatchlistView(true, [{ ...cached, rating: 9, updatedAt: 200 }], pending)
  expect([...refreshed.keys()]).toEqual([...initial.keys()])
  expect(refreshed.get('tv:5')).toMatchObject({ rating: 9, progressStatus: 'watching' })
  expect(cached.progressStatus).toBe('watch-later')
  expect(pebblyWatchlistView(true, [], []).size).toBe(0)
  expect(pebblyWatchlistView(false, [cached], pending).size).toBe(0)
})

test('playback progress sync uses /api/flux/progress with bearer auth', async () => {
  const { loadPebblyProgress, pushPebblyProgress } = await import('@/pebbly')
  const calls: Array<{ url: string; method?: string; auth?: string; body?: unknown }> = []
  const item = {
    tmdbId: 550,
    mediaType: 'movie' as const,
    season: null,
    episode: null,
    position: 2052,
    duration: 8340,
    played: false,
    title: 'Fight Club',
    image: '/poster.jpg',
    releaseDate: '1999-10-15',
    updatedAt: 1000,
  }
  globalThis.fetch = mock(async (url: string, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined
    calls.push({
      url,
      method: init?.method,
      auth: headers?.Authorization,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })
    return Response.json({ items: [item] })
  }) as unknown as typeof fetch

  expect(await loadPebblyProgress(PEBBLY_URL, 'flux_test')).toEqual([item])
  expect(
    await pushPebblyProgress(PEBBLY_URL, 'flux_test', [
      { tmdbId: 550, mediaType: 'movie', position: 2052, duration: 8340, updatedAt: 1000 },
    ]),
  ).toEqual([item])
  expect(calls).toEqual([
    { url: `${PEBBLY_URL}/api/flux/progress`, method: 'GET', auth: 'Bearer flux_test', body: undefined },
    {
      url: `${PEBBLY_URL}/api/flux/progress`,
      method: 'PATCH',
      auth: 'Bearer flux_test',
      body: {
        items: [{ tmdbId: 550, mediaType: 'movie', position: 2052, duration: 8340, updatedAt: 1000 }],
      },
    },
  ])
})
