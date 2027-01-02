import { ImageFactory, type Image } from 'nitro-ui-renderer/hybrids'

/** Small enough to blur in about a millisecond. The image view stretches the result smoothly. */
const WIDTH = 32
const RADIUS = 7
const SIGMA = 3

const kernel = Array.from({ length: 2 * RADIUS + 1 }, (_, index) =>
  Math.exp(-((index - RADIUS) ** 2) / (2 * SIGMA ** 2)),
)
const total = kernel.reduce((sum, weight) => sum + weight, 0)

/** Blurs tightly packed pixels in place. Edge pixels repeat outwards, so the borders keep their colour. */
export function blurPixels(bytes: Uint8Array, width: number, height: number) {
  const channels = bytes.length / (width * height)
  const pass = new Float32Array(bytes.length)
  const run = (
    from: ArrayLike<number>,
    to: Uint8Array | Float32Array,
    length: number,
    step: number,
    lines: number,
    lineStep: number,
    round: number,
  ) => {
    for (let line = 0; line < lines; line += 1)
      for (let at = 0; at < length; at += 1)
        for (let channel = 0; channel < channels; channel += 1) {
          const start = line * lineStep + channel
          let sum = 0
          for (let offset = -RADIUS; offset <= RADIUS; offset += 1) {
            const sample = Math.min(length - 1, Math.max(0, at + offset))
            sum += from[start + sample * step]! * kernel[offset + RADIUS]!
          }
          to[start + at * step] = sum / total + round
        }
  }
  run(bytes, pass, width, channels, height, width * channels, 0)
  run(pass, bytes, height, width * channels, width, channels, 0.5)
}

/** Blurs artwork until nothing in it can be recognised. */
export async function blurImage(source: Image): Promise<Image> {
  const height = Math.max(1, Math.round((WIDTH * source.height) / source.width))
  const raw = await (await source.resizeAsync(WIDTH, height)).toRawPixelDataAsync()
  const bytes = new Uint8Array(raw.buffer.slice(0))
  blurPixels(bytes, raw.width, raw.height)
  return ImageFactory.loadFromRawPixelDataAsync({ ...raw, buffer: bytes.buffer })
}
