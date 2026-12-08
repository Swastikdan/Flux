import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

const accountKey = 'flux.download-account.v1'
const deviceKey = 'flux.download-device.v1'
const stored = new Map<string, string>()
const credentials = JSON.stringify({ username: 'test-user', email: 'test-user@example.com', password: 'test-password' })
const native = {
  promptDownloadAccount: mock((_create: boolean) => Promise.resolve(credentials)),
  listDownloads: mock(() => Promise.resolve('[]')),
  queueDownload: mock((..._args: string[]) => Promise.resolve('')),
}
mock.module('app-fluxstorage', () => ({
  FluxStorage: {
    read: (key: string) => stored.get(key) ?? '',
    write: (key: string, value: string) => stored.set(key, value),
    remove: (key: string) => stored.delete(key),
  },
}))
mock.module('@/online', () => ({ tmdbImdbId: async () => 'tt0123456' }))
mock.module('@/local-library', () => ({ nativeLibrary: () => native }))

const { downloadAccount, onlineDownloadOptions, queueOnlineDownload, signInDownloadAccount } =
  await import('@/online-downloads')
const originalFetch = globalThis.fetch
const account = { username: 'test-user', token: 'fixture-token', deviceId: 'fixture-device' }
const video = { title: 'Fixture', tmdbId: 314, mediaType: 'movie', certification: '' } as const

beforeEach(() => {
  stored.clear()
  stored.set(deviceKey, account.deviceId)
  native.promptDownloadAccount.mockReset()
  native.promptDownloadAccount.mockResolvedValue(credentials)
  native.queueDownload.mockClear()
  native.listDownloads.mockResolvedValue('[]')
})
afterEach(() => { globalThis.fetch = originalFetch })

function mockRequests(responses: Response[]) {
  const requests: Request[] = []
  globalThis.fetch = mock(async (url: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(url, init))
    const response = responses.shift()
    if (!response) throw new Error('Unexpected request')
    return response
  }) as typeof fetch
  return requests
}

test('creates one account automatically and signs in with the generated credentials', async () => {
  let registeredBody: { username: string; email: string; password: string } | undefined
  const requests: Request[] = []
  globalThis.fetch = mock(async (url: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(url, init)
    requests.push(req)
    const path = new URL(req.url).pathname
    if (path === '/v1/auth/register') {
      registeredBody = await req.clone().json() as { username: string; email: string; password: string }
      return new Response(null, { status: 204 })
    }
    if (path === '/v1/auth/login') {
      return Response.json({ token: account.token, username: registeredBody?.username ?? '' })
    }
    throw new Error('Unexpected request')
  }) as typeof fetch

  const created = await signInDownloadAccount(true)
  expect(native.promptDownloadAccount).not.toHaveBeenCalled()
  expect(requests.map((request) => new URL(request.url).pathname)).toEqual(['/v1/auth/register', '/v1/auth/login'])
  expect(registeredBody?.username).toMatch(/^flux[a-z2-9]{10}$/)
  expect(registeredBody?.email).toBe(`${registeredBody?.username}@flux.app`)
  expect(registeredBody?.password.length).toBe(18)
  expect(await requests[1]!.json()).toEqual({
    username: registeredBody!.username,
    password: registeredBody!.password,
    deviceName: 'Flux for Android',
    deviceId: account.deviceId,
  })
  const expected = { username: registeredBody!.username, token: account.token, deviceId: account.deviceId }
  expect(created).toEqual(expected)
  expect(JSON.parse(stored.get(accountKey)!)).toEqual(expected)
  expect(downloadAccount()).toEqual(expected)
})

test('an existing account signs in without sending a registration request', async () => {
  const requests = mockRequests([Response.json(account)])
  expect(await signInDownloadAccount()).toEqual(account)
  expect(native.promptDownloadAccount).toHaveBeenCalledWith(false)
  expect(requests.map((request) => new URL(request.url).pathname)).toEqual(['/v1/auth/login'])
})

test('a missing Movy account reports a login error instead of a title error', async () => {
  const requests = mockRequests([new Response(null, { status: 404 })])
  await expect(signInDownloadAccount()).rejects.toThrow('Check your Movy username and password.')
  expect(requests).toHaveLength(1)
  expect(downloadAccount()).toBeUndefined()
})

test('a cancelled sign-in dialog sends no request', async () => {
  const requests = mockRequests([])
  native.promptDownloadAccount.mockResolvedValueOnce('')
  expect(await signInDownloadAccount(false)).toBeUndefined()
  expect(requests).toHaveLength(0)
})

test('a provider edge rejection stops before login and saves no session', async () => {
  const requests = mockRequests([new Response(null, { status: 403 })])
  await expect(signInDownloadAccount(true)).rejects.toThrow('HTTP 403')
  expect(requests).toHaveLength(1)
  expect(downloadAccount()).toBeUndefined()
})

test('loads quality options and queues a single paid request for concurrent taps', async () => {
  const requests = mockRequests([
    Response.json({ options: [{ quality: '720p', size: '1 MB' }], quota: { remaining: 2 } }),
    Response.json({ url: 'https://test.example.com/fixture.mp4', filename: 'fixture.mp4' }),
  ])
  const choice = await onlineDownloadOptions(account, video)
  expect(choice).toEqual({
    options: [{ quality: '720p', size: '1 MB' }], remaining: 2, imdbId: 'tt0123456',
  })
  const picked = { ...video, imdbId: choice.imdbId }
  await Promise.all([queueOnlineDownload(account, picked, '720p'), queueOnlineDownload(account, picked, '720p')])
  const [options, download] = requests
  expect(options?.headers.get('X-Device-Fingerprint')).toBe(account.deviceId)
  expect(new URL(options!.url).searchParams.get('imdbId')).toBe('tt0123456')
  expect(download?.headers.get('Authorization')).toBe('Bearer fixture-token')
  expect(await download?.json()).toEqual({ title: 'Fixture', tmdbId: '314', imdbId: 'tt0123456', mediaType: 'movie', quality: '720p' })
  expect(requests).toHaveLength(2)
  expect(native.queueDownload).toHaveBeenCalledTimes(1)
  expect(native.queueDownload).toHaveBeenCalledWith(
    JSON.stringify(['movy', 'movie', 314, undefined, undefined, '720p']),
    'https://test.example.com/fixture.mp4', '', 'Fixture · 720p', 'fixture.mp4', '',
  )
})
