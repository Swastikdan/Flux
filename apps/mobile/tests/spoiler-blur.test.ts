import { expect, mock, test } from 'bun:test'

mock.module('nitro-ui-renderer/hybrids', () => ({ ImageFactory: {} }))
const { blurPixels } = await import('@/spoiler-blur')

const WIDTH = 32
const HEIGHT = 18

test('a flat image keeps its colour and opacity right up to the edges', () => {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4).map((_, index) => [200, 90, 10, 255][index % 4]!)
  const before = [...pixels]
  blurPixels(pixels, WIDTH, HEIGHT)
  expect([...pixels]).toEqual(before)
})

test('a hard edge becomes a gradual ramp with no steps', () => {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4).map((_, index) =>
    index % 4 === 3 || Math.floor(index / 4) % WIDTH >= WIDTH / 2 ? 255 : 0,
  )
  blurPixels(pixels, WIDTH, HEIGHT)
  const row = Array.from({ length: WIDTH }, (_, column) => pixels[(5 * WIDTH + column) * 4]!)
  const steps = row.slice(1).map((value, column) => value - row[column]!)
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...steps)).toBeLessThan(40)
  expect([row[0], row[WIDTH - 1]]).toEqual([0, 255])
})
