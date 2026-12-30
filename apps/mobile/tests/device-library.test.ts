import { expect, mock, test } from 'bun:test'
import { organizeVideos } from '@/device-library'

mock.module('app-fluxlibrary', () => ({ FluxLibrary: class {} }))
mock.module('app-fluxstorage', () => ({ FluxStorage: { read: () => '', write: () => {} } }))
const { iterateScannedTitles } = await import('@/local-library')
function video(relativePath: string, durationMs = 0) {
  return {
    name: relativePath.split('/').at(-1)!,
    relativePath,
    volume: 'external_primary',
    uri: `content://media/${relativePath}`,
    modifiedAt: 1000,
    size: 42,
    durationMs,
  }
}
test('separates shows sharing a folder and keeps clips outside metadata matching', async () => {
  const files = [
    'Download/Dune.Part.Two.2024.1080p.mkv',
    'Download/Dark.S01E02.mp4',
    'Download/Dark.S01E03.mp4',
    'Download/Severance.S02E04.mp4',
    'TV/Dark/Season 2/03.mkv',
    'Camera/Trip.2025.mp4',
    'Download/clip.mp4',
  ].map((path) => video(path))
  const { roots, other } = await organizeVideos(files, [], new Map())
  expect(other.map((v) => v.name)).toEqual(['Trip.2025.mp4', 'clip.mp4'])
  const titles = [...iterateScannedTitles(roots, {})].filter((t) => !!t)
  expect(titles.map((t) => t.name)).toEqual(['Dune Part Two', 'Dark', 'Severance'])
  expect(titles[1]?.onlineEpisodes?.[2]?.[0]?.episode).toBe(3)
})
test('manual folders win and removed or renamed videos leave the cached category', async () => {
  const a = video('Movies/Dune.2021.mp4')
  const b = video('Download/clip.mp4')
  const first = await organizeVideos([a, b], [], new Map())
  const manual = {
    ...a,
    uri: 'content://com.android.externalstorage.documents/tree/primary%3AMovies/document/primary%3AMovies%2FDune.2021.mp4',
  }
  const second = await organizeVideos(
    [a],
    [{ name: 'Movies', uri: 'manual', files: [manual] }],
    first.cache,
  )
  expect(second.cache.size).toBe(0)
  expect(second.roots).toEqual([])
  const third = await organizeVideos([{ ...b, uri: a.uri }], [], first.cache)
  expect(third.other).toHaveLength(1)
})

test('numbered siblings form a season, isolated numbers stay unmatched', async () => {
  const one = video('Naruto/145.mp4')
  const first = await organizeVideos([one], [], new Map())
  expect(first.other).toHaveLength(1)
  const second = await organizeVideos([one, video('Naruto/146.mp4')], [], first.cache)
  const title = [...iterateScannedTitles(second.roots, {})].find((t) => !!t)
  expect(title?.name).toBe('Naruto')
  expect(title?.onlineEpisodes?.[1]?.[0]?.episode).toBe(145)
})
