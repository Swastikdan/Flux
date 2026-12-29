import { expect, test } from 'bun:test'
import {
  availableSections,
  defaultOrder,
  homeSections,
  type Lab,
  labEnabled,
  labNames,
  moveSection,
  updateLabs,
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
  expect(homeSections({ ...custom, enabled: {} })).toEqual([
    'resume',
    'local',
    'next',
    'watchlist',
    'discover',
    'server',
  ])
  expect(moveSection(order, 0, -1)).toEqual(order)
})

test('optional Home rows follow the watchlist and respect custom placement and visibility', () => {
  const labs = {
    enabled: { releases: true, recommend: true },
    order: defaultOrder,
    hidden: [],
    people: [],
  }
  expect(homeSections(labs)).toEqual([
    'resume',
    'local',
    'next',
    'watchlist',
    'updates',
    'suggestions',
    'discover',
    'server',
  ])
  const order = moveSection(defaultOrder, defaultOrder.indexOf('suggestions'), -5)
  const custom = { ...labs, order, enabled: { home: true, follow: true, collections: true } }
  expect(homeSections(custom)[0]).toBe('suggestions')
  expect(homeSections(custom)).toContain('updates')
  expect(homeSections({ ...custom, hidden: ['updates'] })).not.toContain('updates')
  expect(homeSections({ ...custom, enabled: { home: true } })).not.toContain('suggestions')
})

test('one move skips inactive experiments without losing them from the layout', () => {
  const labs = { enabled: { home: true }, order: defaultOrder, hidden: [], people: [] }
  const available = availableSections(labs)
  const order = moveSection(defaultOrder, available.indexOf('discover'), -1, available)
  expect(homeSections({ ...labs, order }).slice(-3)).toEqual(['discover', 'watchlist', 'server'])
  expect(order).toContain('updates')
  expect(order).toContain('suggestions')
})
