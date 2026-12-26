import { expect, test } from 'bun:test'
import { playerTracks, preferredTrack } from '@/player-tracks'

test('language metadata wins over duplicate publisher labels in both menus', () => {
  const track = (language: string) => ({ label: 'MoviesMod.org', language, selected: false })
  const { audio, text } = playerTracks(JSON.stringify({
    audio: [track('ben'), track('eng')],
    text: [track('en-US'), track('bn_BD')],
  }))
  expect(audio.map((t) => t.label)).toEqual(['Bengali', 'English'])
  expect(text.map((t) => t.label)).toEqual(['English', 'Bengali'])
  expect(preferredTrack(audio, 'English')).toBe(1)
  expect(preferredTrack(text, 'English')).toBe(0)
  expect(preferredTrack(text, 'Bengali')).toBe(1)
  expect(preferredTrack(text, 'File default')).toBeUndefined()
  expect(preferredTrack(text, 'English', false)).toBe(-1)
  expect(preferredTrack(audio, 'Hindi')).toBeUndefined()
})

test('unknown languages use numbered fallbacks and identifiable titles still work', () => {
  const text = ['MoviesMod.org', 'film.en.sdh.srt', 'English', 'English', 'Bengali'].map(
    (label) => ({ label, language: 'und', selected: false }),
  )
  const tracks = playerTracks(JSON.stringify({ text })).text
  expect(tracks.map((t) => t.label)).toEqual([
    'Subtitle 1', 'English (SDH)', 'English · 3', 'English · 4', 'Bengali',
  ])
  expect(preferredTrack(tracks, 'English')).toBe(1)
})
