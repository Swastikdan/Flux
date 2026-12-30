import { expect, test } from 'bun:test'
import { directPlayerParams, directVideoName, parseDirectVideoUrl } from '@/direct-video'

test('parseDirectVideoUrl accepts valid remote URLs and restricts device URIs', () => {
  expect(parseDirectVideoUrl(' https://example.com/movie.mp4 ')).toBe(
    'https://example.com/movie.mp4',
  )
  expect(parseDirectVideoUrl('https://cdn.example.com/live/master.m3u8?token=1')).toBe(
    'https://cdn.example.com/live/master.m3u8?token=1',
  )
  expect(parseDirectVideoUrl('http://127.0.0.1:8080/video.mp4')).toBe(
    'http://127.0.0.1:8080/video.mp4',
  )

  for (const invalid of [
    '',
    'not a url',
    'javascript:alert(1)',
    'data:video/mp4;base64,AAAA',
    'https://',
    'https://example.com/video.mp4\ninjected',
    'content://media/external/video/media/1',
    'file:///storage/emulated/0/video.mp4',
    '/storage/emulated/0/video.mp4',
  ]) {
    expect(parseDirectVideoUrl(invalid)).toBeNull()
  }

  expect(parseDirectVideoUrl('content://media/external/video/media/1', true)).toBe(
    'content://media/external/video/media/1',
  )
  expect(parseDirectVideoUrl('file:///storage/emulated/0/video.mp4', true)).toBe(
    'file:///storage/emulated/0/video.mp4',
  )
  expect(parseDirectVideoUrl('/storage/emulated/0/video.mp4', true)).toBe(
    '/storage/emulated/0/video.mp4',
  )
  expect(parseDirectVideoUrl('javascript:alert(1)', true)).toBeNull()
})

test('directVideoName and directPlayerParams produce readable titles', () => {
  expect(directVideoName('https://example.com/videos/My%20Movie.mp4?token=abc')).toBe(
    'My Movie.mp4',
  )
  expect(directVideoName('https://example.com/')).toBe('example.com')
  expect(directVideoName('content://media/external/video/media/42')).toBe('42')
  expect(directPlayerParams('https://example.com/clip.m3u8')).toEqual({
    id: 'direct:https://example.com/clip.m3u8',
    direct: { url: 'https://example.com/clip.m3u8', name: 'clip.m3u8' },
  })
})
