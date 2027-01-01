import { expect, test } from 'bun:test'
import {
  artworkSize,
  galleryRatio,
  breakpoint,
  desktopCards,
  desktopGap,
  desktopGutter,
  gridMetrics,
  GRID_GAP,
  GRID_PADDING,
  railPadding,
} from '@/layout-metrics'

test('window classes use tablet and desktop boundaries', () => {
  expect([767, 768, 1099, 1100].map(breakpoint)).toEqual([
    'compact',
    'medium',
    'medium',
    'expanded',
  ])
})

test('poster grids account for the sidebar and retain the three-column phone layout', () => {
  expect(gridMetrics(390, 0)).toEqual({ columns: 3, cardWidth: 110 })
  expect(gridMetrics(768, 176).columns).toBe(4)
  expect(gridMetrics(1920, 176).columns).toBe(8)
  for (let width = 768; width <= 2000; width += 7) {
    for (const inset of [0, 88, 176]) {
      const { columns, cardWidth } = gridMetrics(width, inset)
      const used = columns * cardWidth + (columns - 1) * GRID_GAP + 2 * GRID_PADDING + inset
      expect(used).toBeLessThanOrEqual(width)
      expect(width - used).toBeLessThan(columns)
    }
  }
})

test('desktop shelves and grids fill the window between matching gutters', () => {
  for (const width of [900, 960, 1099, 1100, 1280, 1512]) {
    for (const kind of ['poster', 'wide', 'grid'] as const) {
      const { columns, cardWidth } = desktopCards(width, kind)
      const used = 2 * desktopGutter + columns * cardWidth + (columns - 1) * desktopGap
      expect(used).toBeLessThanOrEqual(width)
      expect(width - used).toBeLessThan(columns)
      if (kind === 'grid') expect(cardWidth).toBeGreaterThanOrEqual(155)
      else if (kind === 'wide') expect(columns).toBe(width >= 1100 ? 4 : 3)
      else expect(columns).toBe(width >= 1100 ? 6 : 5)
    }
  }
})

test('the last shelf cell ends at the same gutter as the first card and grid', () => {
  expect(railPadding.left).toBe(GRID_PADDING)
  expect(railPadding.right).toBeGreaterThanOrEqual(0)
  expect(railPadding.right + GRID_GAP).toBe(GRID_PADDING)
})

test('preview shimmer fits the artwork inside portrait and landscape screens', () => {
  expect(artworkSize(360, 800, 16 / 9)).toEqual({ width: 360, height: 202.5 })
  expect(artworkSize(800, 360, 9 / 16)).toEqual({ width: 202.5, height: 360 })
  expect(artworkSize(360, 800, 2 / 3)).toEqual({ width: 360, height: 540 })
})

test('gallery uses poster proportions until metadata arrives and preserves backdrop sizing', () => {
  expect(artworkSize(940, 2048, galleryRatio('Posters'))).toEqual({ width: 940, height: 1410 })
  expect(galleryRatio('Backdrops')).toBe(16 / 9)
  expect(galleryRatio('Posters', 0.71)).toBe(0.71)
})
