import { expect, mock, test } from 'bun:test'

let answer: () => Promise<string> = async () => '{}'
mock.module('nitro-ui-core', () => ({ Platform: { OS: 'macos' } }))
mock.module('@/desktop', () => ({ desktop: true }))
mock.module('@/server/session', () => ({
  getServerSession: () => null,
  setServerSession: () => {},
  saveServerSession: async () => {},
  clearServerSession: async () => {},
}))
mock.module('@/local-library', () => ({
  nativeLibrary: () => ({ requestServer: () => answer() }),
}))

const { serverJson, ServerUnauthorizedError } = await import('@/server/transport')

const session = {
  address: 'http://127.0.0.1:8765',
  serverId: 'srv-1',
  token: 'test-token',
  user: { id: 1, username: 'owner', role: 'owner' },
  device: { id: 'dev-1', name: 'Mac' },
  connectedAt: 1,
}

test('a server that is not running gives a readable message', async () => {
  answer = () =>
    Promise.reject(
      new Error('Error Domain=NSURLErrorDomain Code=-1004 "Could not connect to the server."'),
    )
  await expect(serverJson(session, '/api/home')).rejects.toThrow(
    /^Couldn’t reach the server. Check that Flux Server is running.$/,
  )
})

test('answers from a running server still come through', async () => {
  answer = async () => JSON.stringify({ status: 200, body: '{"rows":[]}' })
  expect(await serverJson<unknown>(session, '/api/home')).toEqual({ rows: [] })
  answer = async () => JSON.stringify({ status: 500, body: '{"error":"Scan failed"}' })
  await expect(serverJson(session, '/api/home')).rejects.toThrow('Scan failed')
  answer = async () => JSON.stringify({ status: 401, body: '' })
  await expect(serverJson(session, '/api/home')).rejects.toBeInstanceOf(ServerUnauthorizedError)
})
