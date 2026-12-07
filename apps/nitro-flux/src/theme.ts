import regular from '@/assets/fonts/Archivo_400Regular.ttf'
import medium from '@/assets/fonts/Archivo_500Medium.ttf'
import bold from '@/assets/fonts/Archivo_700Bold.ttf'
import black from '@/assets/fonts/Archivo_900Black_Tight.ttf'

export const fonts = { regular, medium, bold, black }

export type AppColors = {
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

// Material 3 Expressive dark tonal ladder aligned with Android colors.xml.
const dark: AppColors = {
  canvas: '#060607',
  surface: '#1F1F26',
  elevated: '#2A2A34',
  hover: '#3C3C49',
  surfaceLow: '#141418',
  tonal: '#32323D',
  onTonal: '#FCFCFC',
  ink: '#FCFCFC',
  muted: '#A6A6B2',
  quiet: '#A6A6B2',
  line: '#40404D',
  brand: '#FCFCFC',
  onBrand: '#18181B',
  danger: '#DB3B3E',
  success: '#17C964',
  amber: '#F7B750',
  backdrop: '#000000',
}

/** Flux is dark-only; every screen and native window shares this palette. */
export function useColors(): AppColors {
  return dark
}

const darkGlass = {
  /** Frosted surface for grouped cards and details panels. */
  surface: 'rgba(24, 24, 30, 0.92)',
  /** Deeper frosted surface for floating overlays. */
  chrome: 'rgba(18, 18, 24, 0.90)',
  /** Solid 100% opaque dark surface for dropdowns and action menus. */
  menu: '#14141A',
  /** Elevated glass for overlays above video playback. */
  hud: 'rgba(14, 14, 18, 0.72)',
  /** Translucent capsule fill for chips, circle controls, and secondary pills. */
  pill: 'rgba(255, 255, 255, 0.12)',
  /** Active lens fill for selected tabs, segments, and menu items. */
  lens: 'rgba(255, 255, 255, 0.18)',
  /** Specular outer hairline border. */
  border: 'rgba(255, 255, 255, 0.18)',
  /** Subtle inner hairline for cards and grouped containers. */
  borderSoft: 'rgba(255, 255, 255, 0.11)',
  /** Crisp specular edge for floating capsules and active lenses. */
  borderStrong: 'rgba(255, 255, 255, 0.26)',
  dockShadow: [{ offsetX: 0, offsetY: 10, blurRadius: 28, spreadDistance: -4, color: 'rgba(0, 0, 0, 0.56)' }] as const,
  menuShadow: [{ offsetX: 0, offsetY: 8, blurRadius: 24, spreadDistance: -2, color: 'rgba(0, 0, 0, 0.52)' }] as const,
  sheetShadow: [{ offsetX: 0, offsetY: -8, blurRadius: 28, spreadDistance: 0, color: 'rgba(0, 0, 0, 0.58)' }] as const,
  pillShadow: [{ offsetX: 0, offsetY: 4, blurRadius: 14, spreadDistance: -2, color: 'rgba(0, 0, 0, 0.36)' }] as const,
} as const

export const glass = darkGlass

export function useGlass() {
  return darkGlass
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
 * Builds an opaque top-to-bottom backdrop gradient that stays solid at `tint`
 * until `holdFraction` (aligning seamlessly with hero artwork fade-outs) and
 * then eases smoothly into `canvas` with zero alpha-premultiplication banding.
 */
export function artworkBackdropGradient(
  tint: string,
  canvas: string,
  holdFraction = 0,
  stops = 18,
) {
  const start = Math.max(0, Math.min(0.95, holdFraction))
  const colors: number[] = []
  const locations: number[] = []
  if (start > 0.01) {
    colors.push(rgba(tint, 1))
    locations.push(0)
  }
  for (let index = 0; index < stops; index += 1) {
    const t = index / (stops - 1)
    const ease = t * t * (3 - 2 * t)
    const loc = start + (1 - start) * t
    colors.push(rgba(mixHex(tint, canvas, ease), 1))
    locations.push(loc)
  }
  return gradient(colors, { x: 0, y: 0 }, { x: 0, y: 1 }, locations)
}

export function canvasFade(canvas: string, start = 0.24, end = 0.54, stops = 24) {
  const colors: number[] = []
  for (let index = 0; index < stops; index += 1) {
    const t = index / (stops - 1)
    let alpha = 0
    if (t >= end) alpha = 1
    else if (t > start) {
      const x = (t - start) / (end - start)
      alpha = x * x * (3 - 2 * x)
    }
    colors.push(rgba(canvas, alpha))
  }
  return colors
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
