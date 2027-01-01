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

test('desktop poster grids fill the window between matching gutters', () => {
  for (const width of [900, 960, 1099, 1100, 1280, 1512]) {
    const { columns, cardWidth } = desktopCards(width, 'poster')
    const used = 2 * desktopGutter + columns * cardWidth + (columns - 1) * desktopGap
    expect(used).toBeLessThanOrEqual(width)
    expect(width - used).toBeLessThan(columns)
  }
})

test('desktop cards keep the proportions of the Flux macOS player', () => {
  const poster = desktopCards(1280, 'poster')
  const wide = desktopCards(1280, 'wide')
  expect(poster).toEqual({ columns: 8, cardWidth: 134 })
  expect(wide).toEqual({ columns: 4, cardWidth: 278 })
  expect(wide.cardWidth / poster.cardWidth).toBeCloseTo(2.07, 1)
  expect(desktopGap / poster.cardWidth).toBeCloseTo(0.147, 2)
  for (let width = 640; width <= 3840; width += 40) {
    const { columns, cardWidth } = desktopCards(width, 'poster')
    expect(cardWidth).toBeGreaterThanOrEqual(112)
    expect(cardWidth).toBeLessThanOrEqual(200)
    if (width >= 1200 && width <= 1804) expect(columns).toBe(8)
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
