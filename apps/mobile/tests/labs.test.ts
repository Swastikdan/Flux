import { expect, mock, test } from 'bun:test'
import type { Lab } from '@/labs'

const stored = new Map<string, string>()
mock.module('app-fluxstorage', () => ({
  FluxStorage: {
    read: (key: string) => stored.get(key) ?? '',
    write: (key: string, value: string) => {
      stored.set(key, value)
    },
    remove: (key: string) => {
      stored.delete(key)
    },
    isForeground: () => true,
  },
}))

const {
  availableSections,
  defaultOrder,
  homeSections,
  labEnabled,
  labNames,
  moveSection,
  updateLabs,
} = await import('@/labs')

test('settings are independent, off by default, and persisted across updates', () => {
  for (const key of Object.keys(labNames) as Lab[]) expect(labEnabled(key)).toBe(false)
  expect(Object.keys(labNames).sort()).toEqual([
    'artwork',
    'downloads',
    'follow',
    'handoff',
    'home',
    'spoilers',
  ])
  updateLabs({ enabled: { home: true, handoff: true } })
  expect(labEnabled('home')).toBe(true)
  expect(labEnabled('handoff')).toBe(true)
  expect(labEnabled('downloads')).toBe(false)
  const saved = JSON.parse(stored.get('flux.labs.v1') ?? '{}') as {
    enabled?: Record<string, boolean>
  }
  expect(saved.enabled).toEqual({ home: true, handoff: true })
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

test('following updates row follows the watchlist and respects custom placement and visibility', () => {
  const labs = {
    enabled: { follow: true },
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
    'discover',
    'server',
  ])
  const order = moveSection(defaultOrder, defaultOrder.indexOf('updates'), -4)
  const custom = { ...labs, order, enabled: { home: true, follow: true } }
  expect(homeSections(custom)[0]).toBe('updates')
  expect(homeSections({ ...custom, hidden: ['updates'] })).not.toContain('updates')
  expect(homeSections({ ...custom, enabled: { home: true } })).not.toContain('updates')
})

test('one move skips inactive sections without losing them from the layout', () => {
  const labs = { enabled: { home: true }, order: defaultOrder, hidden: [], people: [] }
  const available = availableSections(labs)
  const order = moveSection(defaultOrder, available.indexOf('discover'), -1, available)
  expect(homeSections({ ...labs, order }).slice(-3)).toEqual(['discover', 'watchlist', 'server'])
  expect(order).toContain('updates')
})
