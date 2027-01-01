import { expect, mock, test } from 'bun:test'

mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {} }))
const { inkLightPixels } = await import('@/logo-ink')

// One letter per pixel: W white, h half-transparent white, R red, K black, . clear
const shades: Record<string, number[]> = {
  W: [255, 255, 255, 255],
  h: [128, 128, 128, 128],
  R: [20, 30, 200, 255],
  K: [5, 5, 5, 255],
  '.': [0, 0, 0, 0],
}
const draw = (...rows: string[]) => new Uint8Array([...rows.join('')].flatMap((key) => shades[key]!))
const at = (bytes: Uint8Array, pixel: number) => [...bytes.slice(pixel * 4, pixel * 4 + 4)]

test('white lettering darkens while colour, soft edges and transparency stay', () => {
  const logo = draw('......', '.Wh.R.', '......')
  expect(inkLightPixels(logo, 6, 3)).toBe(true)
  expect(at(logo, 7)).toEqual([24, 24, 24, 255])
  expect(at(logo, 8)).toEqual([12, 12, 12, 128])
  expect(at(logo, 10)).toEqual(shades.R!)
  expect(at(logo, 0)).toEqual(shades['.']!)
})

test('lettering inside a tile or outline stays while the letters beside it darken', () => {
  const logo = draw('RRR....', 'RWR..W.', 'RRR....', '.......', '.......')
  expect(inkLightPixels(logo, 7, 3)).toBe(true)
  expect(at(logo, 8)).toEqual(shades.W!)
  expect(at(logo, 12)).toEqual([24, 24, 24, 255])
  for (const kept of [draw('KKK...', 'KWK...', 'KKK...'), draw('WWW', 'WRW', 'WWW')]) {
    const before = [...kept]
    expect(inkLightPixels(kept, kept.length === 36 ? 3 : 6, 3)).toBe(false)
    expect([...kept]).toEqual(before)
  }
})
