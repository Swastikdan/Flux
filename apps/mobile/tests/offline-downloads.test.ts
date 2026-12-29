import { beforeEach, expect, mock, test } from 'bun:test'
import type { Title } from '@/data/catalog'
import type { OfflineDownload } from '@/server/downloads'

const stored = new Map<string, string>()

mock.module('app-fluxstorage', () => ({
  FluxStorage: {
    read: (key: string) => stored.get(key) ?? '',
    write: (key: string, value: string) => stored.set(key, value),
    remove: (key: string) => stored.delete(key),
    isForeground: () => true,
  },
}))

const {
  downloadedTitleIds,
  downloadPercent,
  filterDownloadsForOwner,
  forgetOfflineMeta,
  offlineDownloadFor,
  offlineDownloadsForTitle,
  offlineUriFor,
  pruneOfflineMeta,
  rememberOfflineMeta,
  titleHasOfflineDownload,
} = await import('@/offline-downloads')

const serverSeries: Title = {
  id: 'server-tv-99',
  tmdbId: 1396,
  kind: 'series',
  name: 'Breaking Bad',
  year: 2008,
  rating: 9.5,
  certification: 'TV-MA',
  runtime: 47,
  genres: ['Drama'],
  overview: '',
  posterPath: '/poster.jpg',
  director: '',
  cast: [],
  country: 'US',
  addedAt: 1,
  collectionIds: [],
  source: 'server',
  server: { publicId: 'srv-1', itemId: 10, fileId: null, playFileId: null, parentId: null },
  onlineEpisodes: {
    1: [
      {
        id: 'srv-ep-1',
        titleId: 'server-tv-99',
        season: 1,
        episode: 1,
        name: 'Pilot',
        overview: '',
        runtime: 58,
        stillPath: '',
        fileId: 401,
      },
      {
        id: 'srv-ep-2',
        titleId: 'server-tv-99',
        season: 1,
        episode: 2,
        name: "Cat's in the Bag...",
        overview: '',
        runtime: 48,
        stillPath: '',
        fileId: 402,
      },
    ],
  },
}

beforeEach(() => {
  stored.clear()
})

test('matches server downloads by fileId and persisted metadata and prunes removed keys', () => {
  const key = JSON.stringify(['srv-1', 1, 401])
  rememberOfflineMeta(key, {
    titleId: 'server-tv-99',
    kind: 'series',
    tmdbId: 1396,
    season: 1,
    episode: 1,
    fileId: 401,
  })
  const downloads: OfflineDownload[] = [
    {
      key,
      name: 'Breaking Bad · S1 E1 · Pilot',
      certification: 'TV-MA',
      status: 'completed',
      uri: 'file:///offline/srv-ep1.mkv',
    },
  ]

  const owner = { serverId: 'srv-1', userId: 1 }
  expect(offlineUriFor(downloads, serverSeries, 1, 1, owner)).toBe('file:///offline/srv-ep1.mkv')
  expect(titleHasOfflineDownload(downloads, serverSeries, owner)).toBe(true)
  expect(downloadedTitleIds(downloads, owner)).toEqual(['server-tv-99'])

  pruneOfflineMeta([])
  forgetOfflineMeta(key)
  // Still matches serverSeries by fileId even without metadata
  expect(offlineUriFor(downloads, serverSeries, 1, 1, owner)).toBe('file:///offline/srv-ep1.mkv')
})

test('prefers completed download over failed attempt for the same server file', () => {
  const owner = { serverId: 'srv-1', userId: 1 }
  const key = JSON.stringify(['srv-1', 1, 401])
  const downloads: OfflineDownload[] = [
    {
      key,
      name: 'Breaking Bad · S1 E1 · Pilot',
      certification: 'TV-MA',
      status: 'failed',
      error: 'Network error',
    },
    {
      key,
      name: 'Breaking Bad · S1 E1 · Pilot',
      certification: 'TV-MA',
      status: 'completed',
      uri: 'file:///offline/srv-ep1.mkv',
    },
  ]
  expect(offlineUriFor(downloads, serverSeries, 1, 1, owner)).toBe('file:///offline/srv-ep1.mkv')
  expect(offlineDownloadFor(downloads, serverSeries, 1, 1, owner)?.status).toBe('completed')
})

test('computes percent for paused downloads and lists server title downloads', () => {
  const owner = { serverId: 'srv-1', userId: 1 }
  const paused: OfflineDownload = {
    key: JSON.stringify(['srv-1', 1, 402]),
    name: 'Breaking Bad · S1 E2',
    certification: 'TV-MA',
    status: 'paused',
    bytes: 55,
    total: 100,
  }
  const other: OfflineDownload = {
    key: JSON.stringify(['srv-1', 1, 999]),
    name: 'Other Movie',
    certification: 'PG-13',
    status: 'downloading',
    bytes: 10,
    total: 100,
  }
  expect(downloadPercent(paused)).toBe(55)
  expect(offlineDownloadsForTitle([paused, other], serverSeries, owner)).toEqual([paused])
})

test('isolates server downloads across accounts and servers with identical title and file IDs', () => {
  const accountA = { serverId: 'srv-1', userId: 1 }
  const accountB = { serverId: 'srv-1', userId: 2 }
  const serverB = { serverId: 'srv-2', userId: 1 }
  const keyA = JSON.stringify(['srv-1', 1, 401])
  rememberOfflineMeta(keyA, {
    titleId: 'server-tv-99',
    kind: 'series',
    tmdbId: 1396,
    season: 1,
    episode: 1,
    fileId: 401,
  })
  const downloadA: OfflineDownload = {
    key: keyA,
    name: 'Breaking Bad · S1 E1 · Pilot',
    certification: 'TV-MA',
    status: 'completed',
    uri: 'file:///offline/account-a-ep1.mkv',
  }
  const localOnly: OfflineDownload = {
    key: 'local-file-1',
    name: 'Home Video',
    certification: '',
    status: 'completed',
    uri: 'file:///offline/local-1.mp4',
  }
  rememberOfflineMeta('local-file-1', {
    titleId: 'server-tv-99',
    kind: 'series',
    tmdbId: 1396,
    season: 1,
    episode: 1,
  })
  const localSeries: Title = { ...serverSeries, id: 'local-tv-99', source: 'local' }

  // Account A sees its own server download and local-only downloads.
  expect(filterDownloadsForOwner([downloadA, localOnly], accountA)).toEqual([downloadA, localOnly])
  expect(offlineUriFor([downloadA, localOnly], serverSeries, 1, 1, accountA)).toBe(
    'file:///offline/account-a-ep1.mkv',
  )

  // Account B, another server, and signed-out state never see or play Account A's download.
  for (const other of [accountB, serverB, null]) {
    expect(filterDownloadsForOwner([downloadA, localOnly], other)).toEqual([localOnly])
    expect(offlineUriFor([downloadA, localOnly], serverSeries, 1, 1, other)).toBeUndefined()
    expect(titleHasOfflineDownload([downloadA, localOnly], serverSeries, other)).toBe(false)
    expect(offlineDownloadsForTitle([downloadA, localOnly], serverSeries, other)).toEqual([])
    expect(downloadedTitleIds([downloadA], other)).toEqual([])
  }

  // Local-only downloads stay isolated from server titles and match local titles.
  expect(offlineUriFor([localOnly], serverSeries, 1, 1, accountA)).toBeUndefined()
  expect(offlineUriFor([localOnly], localSeries, 1, 1, null)).toBe('file:///offline/local-1.mp4')
})
