import { expect, test } from 'bun:test'
import { parseResumeRoute, parseResumeTab } from '@/resume-state'

test('parseResumeTab accepts valid primary tabs only', () => {
  expect(parseResumeTab('home')).toBe('home')
  expect(parseResumeTab(' libraries ')).toBe('libraries')
  expect(parseResumeTab('search')).toBe('search')
  expect(parseResumeTab('settings')).toBe('settings')
  expect(parseResumeTab('player')).toBeNull()
  expect(parseResumeTab('')).toBeNull()
})

test('parseResumeRoute restores safe SettingsPage and Title routes only', () => {
  expect(parseResumeRoute(JSON.stringify({ name: 'SettingsPage', params: { page: 'about' } }))).toEqual({
    name: 'SettingsPage',
    params: { page: 'about' },
  })
  expect(
    parseResumeRoute(
      JSON.stringify({ name: 'SettingsPage', params: { page: 'pebbly', returnOnSync: true } }),
    ),
  ).toEqual({
    name: 'SettingsPage',
    params: { page: 'pebbly', returnOnSync: true },
  })
  expect(parseResumeRoute(JSON.stringify({ name: 'Title', params: { id: 'movie:123' } }))).toEqual({
    name: 'Title',
    params: { id: 'movie:123' },
  })
  expect(parseResumeRoute(JSON.stringify({ name: 'Player', params: { id: 'movie:123' } }))).toBeNull()
  expect(parseResumeRoute(JSON.stringify({ name: 'SettingsPage', params: { page: 'unknown' } }))).toBeNull()
  expect(parseResumeRoute(JSON.stringify({ name: 'Title', params: { id: '' } }))).toBeNull()
  expect(parseResumeRoute('{invalid')).toBeNull()
})
