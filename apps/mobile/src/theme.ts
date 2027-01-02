import { createContext, useContext } from 'react'
import regular from '@/assets/fonts/SchibstedGrotesk_400Regular.ttf'
import medium from '@/assets/fonts/SchibstedGrotesk_500Medium.ttf'
import bold from '@/assets/fonts/SchibstedGrotesk_600SemiBold.ttf'
import black from '@/assets/fonts/SchibstedGrotesk_700Bold.ttf'

export const fonts = { regular, medium, bold, black }

const shadow = (offsetY: number, blurRadius: number, spreadDistance: number, opacity: number) =>
  [{ offsetX: 0, offsetY, blurRadius, spreadDistance, color: `rgba(0, 0, 0, ${opacity})` }] as const

const shadows = {
  dockShadow: shadow(10, 28, -4, 0.56),
  menuShadow: shadow(8, 24, -2, 0.52),
  sheetShadow: shadow(-8, 28, 0, 0.58),
  pillShadow: shadow(4, 14, -2, 0.36),
} as const

export type AppColors = {
  shadows: typeof shadows
  scrim: string
  canvas: string
  surface: string
  elevated: string
  hover: string
  surfaceLow: string
  tonal: string
  onTonal: string
  ink: string
  muted: string
  quiet: string
  line: string
  brand: string
  onBrand: string
  danger: string
  success: string
  amber: string
  backdrop: string
}

// Neutral dark grey tonal ladder matching the reference screenshots and Android colors.xml.
const dark: AppColors = {
  shadows,
  scrim: 'rgba(0,0,0,0.66)',
  canvas: '#060606',
  surface: '#18181A',
  elevated: '#232325',
  hover: '#3A3A3D',
  surfaceLow: '#141414',
  tonal: '#2C2C2E',
  onTonal: '#FCFCFC',
  ink: '#FCFCFC',
  muted: '#A6A6A8',
  quiet: '#A6A6A8',
  line: '#3C3C3F',
  brand: '#FCFCFC',
  onBrand: '#181818',
  danger: '#DB3B3E',
  success: '#17C964',
  amber: '#F7B750',
  backdrop: '#000000',
}

/** Every theme shares the dark greys above and brings its own accent. Dark text must read on each accent. */
export const themes = {
  flux: { label: 'Flux', accent: dark.brand },
  sky: { label: 'Sky', accent: '#10CAFD' },
  mint: { label: 'Mint', accent: '#80DBA2' },
  lavender: { label: 'Lavender', accent: '#C79EF7' },
  rose: { label: 'Rose', accent: '#F77F9E' },
  ember: { label: 'Ember', accent: '#F97C3D' },
  gold: { label: 'Gold', accent: '#F4BE4F' },
} as const
export type ThemeId = keyof typeof themes

export function isThemeId(value: unknown): value is ThemeId {
  return Object.keys(themes).includes(value as string)
}

export function themeColors(theme: ThemeId): AppColors {
  return { ...dark, brand: themes[theme].accent }
}

export const ColorContext = createContext(dark)

export function useColors(): AppColors {
  return useContext(ColorContext)
}

export const brandBlue = '#0485F7'

export function rgba(hex: string, alpha: number): number {
  const value = parseInt(hex.replace('#', ''), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return ((r << 24) | (g << 16) | (b << 8) | Math.round(alpha * 255)) >>> 0
}

export function mixHex(a: string, b: string, amountOfB: number): string {
  const parse = (hex: string) => {
    const value = parseInt(hex.replace('#', ''), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  }
  const [ar, ag, ab] = parse(a)
  const [br, bg, bb] = parse(b)
  const clamped = Math.max(0, Math.min(1, amountOfB))
  const mix = (x: number, y: number) => Math.round(x * (1 - clamped) + y * clamped)
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)].map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

export function alphaColor(hex: string, alpha: number): string {
  const value = parseInt(hex.replace('#', ''), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** The pointer-over shade of a control: a light fill darkens, a dark one lightens. */
export function hoverShade(background: unknown, ink: string) {
  if (background === undefined || background === 'transparent') return alphaColor(ink, 0.08)
  if (typeof background !== 'string') return background
  const channels = background.startsWith('#')
    ? [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16))
    : background.match(/[\d.]+/g)?.map(Number)
  if (!channels || channels.length < 3) return background
  const [r, g, b, alpha = 1] = channels as [number, number, number, number?]
  const light = 0.299 * r + 0.587 * g + 0.114 * b > 140
  const shade = (value: number) => Math.round(light ? value * 0.9 : value + (255 - value) * 0.09)
  // A see-through fill shows what is under it, so it also becomes more solid.
  return `rgba(${shade(r)}, ${shade(g)}, ${shade(b)}, ${alpha < 1 ? Math.min(1, alpha + 0.12) : 1})`
}

export function gradient(
  colors: number[],
  start: { x: number; y: number } = { x: 0, y: 0 },
  end: { x: number; y: number } = { x: 0, y: 1 },
  locations?: number[],
) {
  return locations
    ? { type: 'linear-gradient' as const, colors, start, end, locations }
    : { type: 'linear-gradient' as const, colors, start, end }
}

/**
 * Material-style artwork scrim: keeps the upper artwork crisp until `imageEnd`,
 * then continuously dissolves the poster through its ambient tint and down into
 * pure `canvas` black by `blackEnd` without a mid-gradient kink or seam.
 */
export function artworkFadeToCanvas(
  tint: string,
  canvas: string,
  imageEnd = 0.36,
  blackEnd = 0.82,
  stops = 32,
) {
  const hold = Math.max(0.05, Math.min(0.85, imageEnd))
  const end = Math.max(hold + 0.1, Math.min(1, blackEnd))
  const colors: number[] = []
  const locations: number[] = []
  const push = (color: string, alpha: number, at: number) => {
    colors.push(rgba(color, alpha))
    locations.push(Math.max(0, Math.min(1, at)))
  }
  push(tint, 0, 0)
  push(tint, 0, hold)
  for (let index = 1; index <= stops; index += 1) {
    const u = index / stops
    const alpha = 1 - Math.pow(1 - u, 2.2)
    const t = Math.max(0, Math.min(1, (u - 0.12) / 0.88))
    const colorMix = t * t * (3 - 2 * t)
    push(mixHex(tint, canvas, colorMix), alpha, hold + (end - hold) * u)
  }
  if (end < 1) push(canvas, 1, 1)
  return gradient(colors, { x: 0, y: 0 }, { x: 0, y: 1 }, locations)
}

export const motion = {
  fast: 140,
  base: 220,
  slow: 360,
}

export function timeLabel(value: number) {
  const n = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0))
  return n >= 3600
    ? `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
    : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`
}

export function minutesLabel(minutes: number) {
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}
