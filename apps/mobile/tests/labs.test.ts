import { expect, test } from 'bun:test'
import {
  defaultOrder,
  homeSections,
  labEnabled,
  labNames,
  moveSection,
  updateLabs,
  type Lab,
} from '@/labs'

test('experiments are independent and off until explicitly enabled', () => {
  for (const key of Object.keys(labNames) as Lab[]) expect(labEnabled(key)).toBe(false)
  updateLabs({ enabled: { home: true } })
  expect(labEnabled('home')).toBe(true)
  expect(labEnabled('handoff')).toBe(false)
  updateLabs({ enabled: {} })
})
test('turning off home customization restores the default layout without losing edits', () => {
  const order = moveSection(defaultOrder, 1, -1)
  expect(order[0]).toBe('local')
  expect(defaultOrder[0]).toBe('resume')
  const custom = { order, hidden: ['next' as const], people: [], enabled: { home: true } }
  expect(homeSections(custom)).toEqual(['local', 'resume', 'watchlist', 'discover', 'server'])
  expect(homeSections({ ...custom, enabled: {} })).toEqual(defaultOrder)
  expect(moveSection(order, 0, -1)).toEqual(order)
})
