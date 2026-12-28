import { expect, test } from 'bun:test'
import { toggleArtwork } from '@/artwork-preferences'

test('gallery changes preserve the other artwork and other titles when replacing and restoring defaults', () => {
  const initial = { a: { posterPath: '/1', backdropPath: '/2' }, b: { posterPath: '/3' } }
  const changed = toggleArtwork(initial, 'a', 'posterPath', '/4')
  expect(changed.a).toEqual({ posterPath: '/4', backdropPath: '/2' })
  expect(initial.a.posterPath).toBe('/1')
  const restored = toggleArtwork(changed, 'a', 'posterPath', '/4')
  expect(restored.a).toEqual({ backdropPath: '/2' })
  expect(toggleArtwork(restored, 'a', 'backdropPath', '/2')).toEqual({ b: { posterPath: '/3' } })
})
