import { useColorScheme } from 'nitro-ui-renderer'
import regular from './assets/fonts/Archivo_400Regular.ttf'
import medium from './assets/fonts/Archivo_500Medium.ttf'
import bold from './assets/fonts/Archivo_700Bold.ttf'
import black from './assets/fonts/Archivo_900Black.ttf'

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

const dark: AppColors = {
  canvas: '#0A0A0A',
  surface: '#171717',
  elevated: '#202020',
  hover: '#2A2A2A',
  ink: '#FAFAFA',
  muted: '#A1A1A1',
  quiet: '#767676',
  line: '#2A2A2A',
  brand: '#FAFAFA',
  onBrand: '#0A0A0A',
  danger: '#F87171',
  success: '#4ADE80',
  amber: '#FBBF24',
  backdrop: '#050505',
}

const light: AppColors = {
  canvas: '#F5F5F5',
  surface: '#FFFFFF',
  elevated: '#FFFFFF',
  hover: '#EDEDED',
  ink: '#111111',
  muted: '#737373',
  quiet: '#A3A3A3',
  line: '#E4E4E4',
  brand: '#111111',
  onBrand: '#FAFAFA',
  danger: '#DC2626',
  success: '#16A34A',
  amber: '#D97706',
  backdrop: '#E8E8E8',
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
