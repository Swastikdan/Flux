import { ImageFactory, type Image } from 'nitro-ui-renderer/hybrids'

const INK = 24
/** Above this share of solid pixels the logo brings its own background, so its text already reads. */
const PLATE = 0.6
/** Colour difference between channels at which a pixel counts as coloured and keeps its hue. */
const COLORED = 90

/**
 * Turns white and grey lettering dark in place, keeping colours and soft edges. Lettering that sits
 * inside a coloured or outlined shape already reads, so it stays. Expects 4-byte premultiplied pixels.
 * Returns false when nothing changed.
 */
export function inkLightPixels(bytes: Uint8Array, width: number, alphaIndex: 0 | 3): boolean {
  const count = bytes.length / 4
  const color = alphaIndex === 0 ? 1 : 0
  const alphaAt = (pixel: number) => bytes[pixel * 4 + alphaIndex]!
  // How far each pixel should move to ink: fully for white, not at all for colours and black.
  const amounts = new Float32Array(count)
  let solid = 0
  for (let pixel = 0; pixel < count; pixel += 1) {
    const alpha = alphaAt(pixel) / 255
    if (alpha < 0.02) continue
    if (alpha > 0.8) solid += 1
    const at = pixel * 4 + color
    const max = Math.max(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!) / alpha
    const min = Math.min(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!) / alpha
    const amount = Math.max(0, 1 - (max - min) / COLORED) * Math.min(1, max / 160)
    if (amount > 0.15) amounts[pixel] = amount
  }
  if (solid > count * PLATE) return false

  let changed = false
  const seen = new Uint8Array(count)
  const letter: number[] = []
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || !amounts[start]) continue
    letter.length = 0
    letter.push(start)
    seen[start] = 1
    let open = 0
    let enclosed = 0
    for (let index = 0; index < letter.length; index += 1) {
      const pixel = letter[index]!
      const column = pixel % width
      for (const next of [
        column > 0 ? pixel - 1 : -1,
        column < width - 1 ? pixel + 1 : -1,
        pixel - width,
        pixel + width,
      ]) {
        if (next < 0 || next >= count) open += 1
        else if (amounts[next]) {
          if (!seen[next]) {
            seen[next] = 1
            letter.push(next)
          }
        } else if (alphaAt(next) > 127) enclosed += 1
        else open += 1
      }
    }
    if (enclosed > open) continue
    changed = true
    for (const pixel of letter) {
      const amount = amounts[pixel]!
      const ink = (INK * alphaAt(pixel) * amount) / 255
      for (let at = pixel * 4 + color; at < pixel * 4 + color + 3; at += 1)
        bytes[at] = Math.round(bytes[at]! * (1 - amount) + ink)
    }
  }
  return changed
}

/** Redraws a logo made for dark artwork so it reads on a light page. */
export async function inkLogo(image: Image, pixelHeight: number): Promise<Image> {
  const scale = Math.min(1, pixelHeight / image.height)
  const sized =
    scale < 1
      ? await image.resizeAsync(Math.round(image.width * scale), Math.round(image.height * scale))
      : image
  const raw = await sized.toRawPixelDataAsync()
  const alphaIndex =
    raw.pixelFormat === 'BGRA' || raw.pixelFormat === 'RGBA'
      ? 3
      : raw.pixelFormat === 'ARGB' || raw.pixelFormat === 'ABGR'
        ? 0
        : undefined
  if (alphaIndex === undefined) return image
  const bytes = new Uint8Array(raw.buffer.slice(0))
  if (!inkLightPixels(bytes, raw.width, alphaIndex)) return image
  return ImageFactory.loadFromRawPixelDataAsync({ ...raw, buffer: bytes.buffer })
}
