import { expect, test } from 'bun:test'
import { mobileFallbackQuality, playbackClock, playbackRequest, type PlaybackSource } from '@/server/playback-source'

const headers = { Authorization: 'Bearer test' }
const url = 'http://localhost:7010/api/stream/1/transcode'

test('uses only supported lower qualities for automatic fallback', () => {
  expect(mobileFallbackQuality(['1080', '720', '480'])).toBe('720')
  expect(mobileFallbackQuality(['480', '360'])).toBe('480')
  expect(mobileFallbackQuality([])).toBeUndefined()
})

test('reopens converted playback at the requested episode time', () => {
  const source: PlaybackSource = { kind: 'live', url, headers, quality: '480', startAt: 125.25 }
  expect(playbackRequest(source)).toEqual({ url: `${url}?quality=480&start=125.250`, startAt: 0 })
  expect(playbackClock(source, 10, 200, 400)).toEqual({ position: 135.25, duration: 400 })
  expect(playbackRequest({ ...source, startAt: 0 })).toEqual({ url: `${url}?quality=480`, startAt: 0 })
  expect(playbackRequest({ ...source, quality: undefined })).toEqual({ url: `${url}?start=125.250`, startAt: 0 })
})

test('original and prepared streams still use native seeking and duration', () => {
  for (const kind of ['original', 'prepared'] as const) {
    const source: PlaybackSource = { kind, url, headers, startAt: 25 }
    expect(playbackRequest(source)).toEqual({ url, startAt: 25 })
    expect(playbackClock(source, 30, 400, 380)).toEqual({ position: 30, duration: 400 })
  }
})
