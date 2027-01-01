import { expect, test } from 'bun:test'
import type { Title } from '@/data/catalog'
import { matchRustImport } from '@/rust-import'

const titles = [
  { id: 'movie', filePath: 'file:///Movies/Am%C3%A9lie.mkv' },
  {
    id: 'show',
    onlineEpisodes: {
      1: [
        { season: 1, episode: 1, filePath: 'file:///TV/Show/S01E01.mkv' },
        { season: 1, episode: 2, filePath: 'file:///TV/Show/S01E02.mkv' },
      ],
    },
  },
] as unknown as Title[]

test('a Rust library moves over by file, and missing drives wait', () => {
  const away = 'file:///Volumes/Away/Film.mkv'
  const found = matchRustImport(titles, {
    progress: [
      { uri: 'file:///TV/Show/S01E02.mkv', position: 300, duration: 1200 },
      // The same name with a separate accent.
      { uri: 'file:///Movies/Ame%CC%81lie.mkv', position: 60, duration: 7000 },
      { uri: away, position: 5, duration: 10 },
    ],
    watchlist: ['file:///TV/Show/S01E01.mkv', away],
    hidden: [],
    collections: [
      { name: 'Favourites', files: ['file:///Movies/Am%C3%A9lie.mkv', away] },
      { name: 'Empty', files: [] },
    ],
  })
  expect(found.progress).toEqual([
    { id: 'show', progress: { position: 300, duration: 1200, season: 1, episode: 2 } },
    { id: 'movie', progress: { position: 60, duration: 7000 } },
  ])
  expect(found.watchlist).toEqual(['show'])
  expect(found.collections).toEqual([
    { id: 'rust-Favourites', name: 'Favourites', titleIds: ['movie'] },
    { id: 'rust-Empty', name: 'Empty', titleIds: [] },
  ])
  expect(found.rest).toEqual({
    progress: [{ uri: away, position: 5, duration: 10 }],
    watchlist: [away],
    hidden: [],
    collections: [{ name: 'Favourites', files: [away] }],
  })
  expect(matchRustImport(titles, { progress: [], watchlist: [], hidden: [], collections: [] }).rest).toBeUndefined()
})
