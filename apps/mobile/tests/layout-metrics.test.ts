import { expect, test } from 'bun:test'
import { breakpoint, gridMetrics, GRID_GAP, GRID_PADDING, railPadding } from '@/layout-metrics'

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

test('the last shelf cell ends at the same gutter as the first card and grid', () => {
  expect(railPadding.left).toBe(GRID_PADDING)
  expect(railPadding.right).toBeGreaterThanOrEqual(0)
  expect(railPadding.right + GRID_GAP).toBe(GRID_PADDING)
})
