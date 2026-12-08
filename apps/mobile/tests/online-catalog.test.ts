import { afterEach, expect, mock, test } from 'bun:test'

mock.module('app-fluxlibrary', () => ({ FluxLibrary: class {} }))
mock.module('app-fluxstorage', () => ({
  FluxStorage: { read: () => '', write: () => {} },
}))

const { fetchOnlineHome, searchOnline } = await import('@/online')
const { queryClient } = await import('@/query')
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  queryClient.clear()
})

test('Home refresh removes an emptied shelf and retains a shelf whose request failed', async () => {
  const language = 'en-US'
  const region = 'US'
  const title = { id: 42, title: 'Fixture', poster_path: '/poster.jpg' }
  globalThis.fetch = mock(async () => Response.json({ results: [title] })) as typeof fetch
  const initial = await fetchOnlineHome(language, region)
  expect(initial.featured.map((item) => item.name)).toEqual(['Fixture'])
  expect(initial.rows.some((row) => row.key === 'airing-now')).toBe(true)

  globalThis.fetch = mock(async (url) => {
    if (String(url).includes('/tv/on_the_air')) return Response.json({})
    return Response.json({ results: [] })
  }) as typeof fetch
  const refreshed = await fetchOnlineHome(language, region)
  expect(refreshed.featured).toEqual([])
  expect(refreshed.rows.map((row) => row.key)).toEqual(['airing-now'])
  expect(refreshed.rows[0]?.items.map((item) => item.name)).toEqual(['Fixture'])
})

test('a superseded search aborts the transport', async () => {
  const controller = new AbortController()
  const transportAborted = mock(() => {})
  globalThis.fetch = mock((_url, options) => new Promise<Response>((_, reject) => {
    const signal = options?.signal
    signal?.addEventListener('abort', () => {
      transportAborted()
      reject(signal.reason)
    }, { once: true })
  })) as typeof fetch
  const search = searchOnline('superseded', undefined, controller.signal)
  controller.abort()
  await expect(search).rejects.toThrow('Request cancelled.')
  expect(transportAborted).toHaveBeenCalledTimes(1)
})
