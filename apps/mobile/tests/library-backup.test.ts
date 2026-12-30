import { expect, mock, test } from 'bun:test'
import type { LibraryRoot, LocalMatch } from '@/local-library'

mock.module('app-fluxlibrary', () => ({ FluxLibrary: class {} }))
mock.module('app-fluxstorage', () => ({ FluxStorage: { read: () => '', write: () => {} } }))
const { scannedTitleId, scannedSeriesId } = await import('@/local-library')
const { serializeLibraryBackup, parseLibraryBackup, restoreLibraryMatches } = await import(
  '@/library-backup'
)

const video = {
  uri: 'content://media/37',
  volume: 'external_primary',
  name: 'Clip.mkv',
  originalPath: 'Downloads/Clip.mkv',
  relativePath: 'Show/Season 2/Clip.mkv',
  size: 501,
  modifiedAt: 4000,
}
const root: LibraryRoot = { uri: 'device:tv', name: 'Shows', kind: 'tv', files: [video] }
const fileId = scannedTitleId(video.uri)
const showId = scannedSeriesId(root.uri, 'Show')
const show: LocalMatch = {
  kind: 'series',
  tmdbId: 25,
  name: 'Show',
  year: 2020,
  genres: [],
  cast: [],
  rating: 8,
  runtime: 25,
  certification: 'PG',
  overview: 'Series',
  posterPath: '/poster.jpg',
  director: '',
  country: '',
  episodeMeta: { 2: { 7: { name: 'Home' } } },
}
const raw = serializeLibraryBackup([root], {
  [showId]: show,
  [fileId]: { ...show, season: 2, episode: 7 },
})
const backup = parseLibraryBackup(raw)

test('restore maps episode and series matches onto freshly scanned IDs', () => {
  const uri = 'content://media/83'
  const updated = { ...root, uri: 'device:other', files: [{ ...video, uri }] }
  const result = restoreLibraryMatches(backup, [updated])
  expect(result[scannedTitleId(uri)]?.episode).toBe(7)
  expect(result[scannedSeriesId(updated.uri, 'Show')]?.episodeMeta?.[2]?.[7]?.name).toBe('Home')
  expect(result[fileId]).toBeUndefined()
  expect(raw).not.toContain(video.uri)
  for (const change of [
    { size: 5 },
    { modifiedAt: 6000 },
    { volume: 'sd' },
    { originalPath: 'Other/Clip.mkv' },
  ]) {
    expect(restoreLibraryMatches(backup, [{ ...root, files: [{ ...video, ...change }] }])).toEqual(
      {},
    )
  }
})

test('manual folder restore requires the same reauthorized tree and matching file', () => {
  const manual = { ...root, uri: 'content://provider/tree/series' }
  const data = parseLibraryBackup(serializeLibraryBackup([manual], { [fileId]: show }))
  expect(data.folders).toEqual([{ uri: manual.uri, kind: 'tv', name: 'Shows' }])
  expect(data.device).toBe(false)
  expect(
    restoreLibraryMatches(data, [{ ...manual, uri: 'content://provider/tree/another' }]),
  ).toEqual({})
  expect(restoreLibraryMatches(data, [manual])[fileId]?.name).toBe(show.name)
})

test('backup rejects unknown formats and strips unsafe URLs, unrelated records and nested playback fields', () => {
  expect(() => parseLibraryBackup('{}')).toThrow()
  const injected = {
    ...show,
    posterPath: 'https://invalid.example/poster.jpg',
    server: { token: 'private' },
    episodeMeta: { 2: { 7: { filePath: 'file:///private', name: 'Home' } } },
  }
  const serialized = serializeLibraryBackup([root], {
    [showId]: injected,
    unrelated: { ...show, name: 'private' },
  })
  expect(serialized).not.toContain('private')
  const data = JSON.parse(raw)
  data.matches[showId] = injected
  const restored = restoreLibraryMatches(parseLibraryBackup(JSON.stringify(data)), [root])
  expect(JSON.stringify(restored)).not.toContain('private')
  expect(restored[showId]?.posterPath).toBe('')
})
