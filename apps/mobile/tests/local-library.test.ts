import { playbackSource } from '@/media-source'
import { beforeEach, expect, mock, test } from 'bun:test'
import type { LibraryRoot } from '@/local-library'

const scanFolder = mock(async (_uri: string) => '')
mock.module('app-fluxlibrary', () => ({
  FluxLibrary: class {
    scanFolder = scanFolder
  },
}))
mock.module('app-fluxstorage', () => ({ FluxStorage: { read: () => '', write: () => {} } }))

const { refreshLibraryFolder, iterateScannedTitles, mergeScannedMatches } = await import(
  '@/local-library'
)

const first = {
  uri: 'content://first',
  name: 'Movie.2021.mkv',
  relativePath: 'Movie.2021.mkv',
  size: 100,
  modifiedAt: 200,
}
const second = {
  uri: 'content://second',
  name: 'Other.2022.mp4',
  relativePath: 'Other.2022.mp4',
  size: 120,
  modifiedAt: 300,
}
const root: LibraryRoot = {
  uri: 'content://root',
  name: 'Movies',
  kind: 'movies',
  files: [first, second],
}

beforeEach(() => scanFolder.mockReset())

test('concurrent refreshes share a scan and keep the original catalog when the folder is unchanged', async () => {
  scanFolder.mockResolvedValue(JSON.stringify(root))
  const results = await Promise.all([refreshLibraryFolder(root), refreshLibraryFolder(root)])
  expect(scanFolder).toHaveBeenCalledTimes(1)
  expect(results[0]).toBe(root)
  expect(results[1]).toBe(root)
})

test('a rescan keeps unchanged files and reindexes a renamed video', async () => {
  const renamed = { ...second, name: 'New.Name.2023.mp4', relativePath: 'New.Name.2023.mp4' }
  scanFolder.mockResolvedValue(JSON.stringify({ ...root, files: [first, renamed] }))
  const refreshed = (await refreshLibraryFolder(root))!
  expect(refreshed.files[0]).toBe(first)
  expect(refreshed.files[1]).toEqual(renamed)
  expect(Array.from(iterateScannedTitles([refreshed], {})).map((title) => title?.year)).toEqual([
    2021, 2023,
  ])
})

test('a failed folder scan can be retried and an empty metadata result keeps existing state', async () => {
  scanFolder.mockRejectedValueOnce(new Error('Folder not accessible'))
  scanFolder.mockResolvedValueOnce(JSON.stringify(root))
  expect(await refreshLibraryFolder(root)).toBeNull()
  expect(await refreshLibraryFolder(root)).toBe(root)
  const matches = {}
  expect(mergeScannedMatches(matches, {})).toBe(matches)
})

test('discovery entries and missing episodes never play another file', () => {
  const movie = Array.from(iterateScannedTitles([root], {}))[0]!
  expect(playbackSource(movie)).toBe(first.uri)
  expect(playbackSource({ ...movie, source: 'online' })).toBeUndefined()
  expect(playbackSource({ ...movie, kind: 'series' }, 2, 5)).toBeUndefined()
})
