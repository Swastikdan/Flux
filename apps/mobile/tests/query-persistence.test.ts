import { expect, mock, spyOn, test } from 'bun:test'

const storageKey = 'flux.query-cache.v1'
let snapshot = ''
const writes: string[] = []
let resolveWrite: (() => void) | undefined

mock.module('app-fluxstorage', () => ({
  FluxStorage: {
    read: (key: string) => (key === storageKey ? snapshot : ''),
    write: (key: string, value: string) => {
      if (key !== storageKey) return
      writes.push(value)
      resolveWrite?.()
    },
  },
}))

const { clearPersistedQueries, hydrateQueryCache, queryClient, queryKeys } = await import('@/query')

function waitForWrite() {
  return new Promise<void>((resolve) => {
    resolveWrite = resolve
  })
}

test('restore validates keys and identities and only registers the active catalog', async () => {
  const { getTitle } = await import('@/data/catalog')
  const now = Date.now()
  const title = {
    id: 'online-movie-42',
    tmdbId: 42,
    kind: 'movie',
    source: 'online',
    name: 'Fixture',
    overview: '',
    posterPath: '',
    genres: [],
    cast: [],
    collectionIds: [],
  }
  const fresh = queryKeys.onlineHome('en-US', 'US', 'IN')
  const stale = queryKeys.onlineTrending('en-US', 'off', 'IN')
  const foreign = queryKeys.onlineSearch('fixture', 'all', 'de-DE', 'off', 'DE')
  const otherRegion = queryKeys.onlineTitle(title.id, 'en-US', 'US', 'US')
  const wrongId = queryKeys.onlineTitle('online-movie-43', 'en-US', 'US', 'IN')
  const invalidated = queryKeys.personDetails(19, 'Person', 'en-US')
  const home = { rows: [], featured: [title] }
  const entry = (queryKey: readonly unknown[], data: unknown, updatedAt = now) => ({
    queryKey,
    data,
    updatedAt,
  })
  snapshot = JSON.stringify([
    entry(['online', 'home'], home),
    entry(['online', 'trending', 'en-US', 'bogus', 'US'], []),
    entry(['online', 'search', 'all', 'en-US', 'old key'], []),
    entry(wrongId, title),
    entry(otherRegion, { ...title, name: 'Other region' }),
    entry(foreign, [{ ...title, name: 'Foreign' }]),
    entry(queryKeys.onlineCollection(10, 'en-US'), { id: 12, name: 'Other', parts: [] }),
    entry(queryKeys.onlineSeason('online-tv-1', 1, 'en-US'), [
      { name: 'Pilot', episode: 1, season: 2, titleId: 'online-tv-1' },
    ]),
    entry(queryKeys.onlineTrending('fr-FR'), [], now + 60_000),
    entry(queryKeys.onlineTrending('ja-JP'), [], now - 25 * 60 * 60_000),
    entry(invalidated, null),
    entry(fresh, home),
    entry(stale, [], now - 6 * 60_000),
  ])
  clearPersistedQueries(['person'])
  hydrateQueryCache('en-US', 'US', 'IN')
  expect(
    queryClient
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey),
  ).toEqual([otherRegion, foreign, fresh, stale])
  expect(getTitle(title.id)?.name).toBe('Fixture')
  const fetchHome = mock(async () => ({ rows: [], featured: [] }))
  expect(await queryClient.fetchQuery({ queryKey: fresh, queryFn: fetchHome })).toEqual(home)
  expect(fetchHome).not.toHaveBeenCalled()
  const refresh = mock(async () => [title])
  await queryClient.fetchQuery({ queryKey: stale, queryFn: refresh })
  expect(refresh).toHaveBeenCalledTimes(1)
  queryClient.clear()
})

test('search keys partition data by filter and account without embedding credentials', () => {
  const search = queryKeys.onlineSearch(' Arrival ', 'movie', 'en-US', 'teen', 'US')
  expect(search).toEqual(queryKeys.onlineSearch('Arrival', 'movie', 'en-US', 'teen', 'US'))
  expect(search).not.toEqual(queryKeys.onlineSearch('Arrival', 'tv', 'en-US', 'teen', 'US'))
  expect(search).not.toEqual(queryKeys.onlineSearch('Arrival', 'movie', 'en-US', 'off', 'US'))
  expect(search).not.toEqual(queryKeys.onlineSearch('Arrival', 'movie', 'en-US', 'teen', 'GB'))
  const session = {
    serverId: 'server',
    user: { id: 1, username: 'owner', role: 'owner' },
    token: 'secret',
    address: 'localhost',
    device: { id: 'mac', name: 'Mac' },
    connectedAt: 10,
  }
  const key = queryKeys.serverSearch(session, 'arrival')
  expect(key).not.toEqual(queryKeys.serverSearch({ ...session, connectedAt: 11 }, 'arrival'))
  expect(key).not.toEqual(
    queryKeys.serverSearch({ ...session, user: { ...session.user, id: 2 } }, 'arrival'),
  )
  expect(JSON.stringify(key)).not.toContain('secret')
})

test('persistence reuses unchanged entries and removes cleared query data', async () => {
  hydrateQueryCache('en-US', 'US')
  const trending = queryKeys.onlineTrending('en-US')
  const recents = queryKeys.onlineSearch('arrival', 'all', 'en-US')
  const trendingData = [{ id: 'online-movie-1', name: 'Fixture' }]
  let write = waitForWrite()
  queryClient.setQueryData(trending, trendingData)
  await write

  const stringify = JSON.stringify
  const watched = spyOn(JSON, 'stringify').mockImplementation((value: unknown) => stringify(value))
  try {
    write = waitForWrite()
    queryClient.setQueryData(recents, [])
    await write
    expect(
      watched.mock.calls.some(([value]) => (value as { data?: unknown })?.data === trendingData),
    ).toBe(false)
    expect(
      JSON.parse(writes.at(-1)!).map(({ queryKey }: { queryKey: unknown }) => queryKey),
    ).toEqual([recents, trending])

    write = waitForWrite()
    clearPersistedQueries(recents)
    await write
    expect(JSON.parse(writes.at(-1)!)).toMatchObject([{ queryKey: trending, data: trendingData }])
  } finally {
    watched.mockRestore()
    queryClient.clear()
  }
})
