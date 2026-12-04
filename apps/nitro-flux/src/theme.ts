import { useColorScheme } from 'nitro-ui-renderer'
import regular from './assets/fonts/Archivo_400Regular.ttf'
import medium from './assets/fonts/Archivo_500Medium.ttf'
import bold from './assets/fonts/Archivo_700Bold.ttf'
import black from './assets/fonts/Archivo_900Black_Tight.ttf'

export const fonts = { regular, medium, bold, black }

export type AppColors = {
  canvas: string
  surface: string
  elevated: string
  hover: string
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

// Mirrors the HeroUI Native tokens used by apps/mobile (variables.css plus the
// monochrome accent override in global.css), so both apps paint the same.
const dark: AppColors = {
  canvas: '#060607',
  surface: '#18181B',
  elevated: '#232325',
  hover: '#27272A',
  ink: '#FCFCFC',
  muted: '#9F9FA9',
  quiet: '#9F9FA9',
  line: '#28282C',
  brand: '#FCFCFC',
  onBrand: '#18181B',
  danger: '#DB3B3E',
  success: '#17C964',
  amber: '#F7B750',
  backdrop: '#000000',
}

const light: AppColors = {
  canvas: '#F5F5F5',
  surface: '#FFFFFF',
  elevated: '#EFEFF0',
  hover: '#EAEAEA',
  ink: '#18181B',
  muted: '#71717A',
  quiet: '#71717A',
  line: '#DEDEE0',
  brand: '#18181B',
  onBrand: '#FCFCFC',
  danger: '#FF383C',
  success: '#17C964',
  amber: '#F5A524',
  backdrop: '#000000',
}

export function useColors(): AppColors {
  return useColorScheme() === 'dark' ? dark : light
}

export const brandBlue = '#0485F7'

export function rgba(hex: string, alpha: number): number {
  const value = parseInt(hex.replace('#', ''), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return ((r << 24) | (g << 16) | (b << 8) | Math.round(alpha * 255)) >>> 0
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
) {
  return { type: 'linear-gradient' as const, colors, start, end }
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
