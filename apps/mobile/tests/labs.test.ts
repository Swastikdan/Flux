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

const { defaultOrder, homeSections, labEnabled, labNames, moveSection, updateLabs } =
  await import('@/labs')

test('handoff defaults on and honors an explicit opt-out', () => {
  expect(Object.keys(labNames).sort()).toEqual(['backup', 'clips', 'discovery', 'downloads', 'handoff', 'lightMode', 'spoilers'])
  for (const key of Object.keys(labNames) as Lab[]) expect(labEnabled(key)).toBe(key === 'handoff')
  updateLabs({ enabled: { handoff: false } })
  expect(labEnabled('handoff')).toBe(false)
  expect(labEnabled('downloads')).toBe(false)
  expect(JSON.parse(stored.get('flux.labs.v1') ?? '{}').enabled).toEqual({ handoff: false })
  updateLabs({ enabled: {} })
})

test('Home honors saved order and visibility without enabling any features', () => {
  const order = moveSection(defaultOrder, 1, -1)
  const custom = { order, hidden: ['next' as const], people: [], enabled: {} }
  expect(homeSections(custom)).toEqual(['local', 'resume', 'watchlist', 'updates', 'discover', 'server', 'playUrl'])
  expect(homeSections({ ...custom, order: defaultOrder, hidden: [] })).toEqual(defaultOrder)
  expect(defaultOrder[0]).toBe('resume')
  expect(defaultOrder[defaultOrder.length - 1]).toBe('playUrl')
  expect(moveSection(order, 0, -1)).toEqual(order)
  expect(moveSection(order, order.length - 1, 1)).toEqual(order)
  expect(moveSection(order, 0, 1)).toEqual(defaultOrder)
})

test('following updates can be moved or hidden even before following someone', () => {
  const order = moveSection(defaultOrder, defaultOrder.indexOf('updates'), -4)
  const custom = { order, hidden: [], people: [], enabled: {} }
  expect(homeSections(custom)[0]).toBe('updates')
  expect(homeSections({ ...custom, hidden: ['updates'] })).not.toContain('updates')
})
