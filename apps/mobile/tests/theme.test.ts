import { expect, test } from 'bun:test'
import { isThemeId, themeColors, themes, type ThemeId } from '@/theme'

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

test('every theme has its own accent, readable on cards and under dark text', () => {
  const ids = Object.keys(themes) as ThemeId[]
  expect(new Set(ids.map((id) => themeColors(id).brand)).size).toBe(ids.length)
  for (const id of ids) {
    const { brand, onBrand, tonal } = themeColors(id)
    expect(contrast(brand, tonal)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(onBrand, brand)).toBeGreaterThanOrEqual(4.5)
  }
})

test('saved choices that are not a theme are rejected', () => {
  for (const value of ['light', 'dark', 'system', 'black', 'toString', undefined]) expect(isThemeId(value)).toBe(false)
})
