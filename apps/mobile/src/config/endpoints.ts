/**
 * Centralized external service URLs, timeouts, and cache limits for Flux Mobile.
 * Every endpoint supports build-time or runtime overrides via `EXPO_PUBLIC_*` / `FLUX_*` env vars.
 */

function envSource(): Record<string, string | undefined> | undefined {
  return (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env
}

function env(keys: readonly string[], fallback: string): string {
  const source = envSource()
  if (source) {
    for (const key of keys) {
      const value = source[key]?.trim()
      if (value) return value.replace(/\/+$/, '')
    }
  }
  return fallback
}

function envList(keys: readonly string[], fallback: readonly string[]): string[] {
  const source = envSource()
  if (source) {
    for (const key of keys) {
      const raw = source[key]?.trim()
      if (raw) {
        const parsed = raw
          .split(',')
          .map((item: string) => item.trim().replace(/\/+$/, '').toLowerCase())
          .filter(Boolean)
        if (parsed.length) return parsed
      }
    }
  }
  return [...fallback]
}

export const TMDB_API_BASE = env(
  ['EXPO_PUBLIC_TMDB_API_URL', 'FLUX_TMDB_API_URL'],
  'https://api.themoviedb.org/3',
)

export const TMDB_IMAGE_BASE = env(
  ['EXPO_PUBLIC_TMDB_IMAGE_URL', 'FLUX_TMDB_IMAGE_URL'],
  'https://image.tmdb.org/t/p',
)

/** Public TMDB read token bundled for online mode; override via `EXPO_PUBLIC_TMDB_TOKEN` or `FLUX_TMDB_TOKEN`. */
export const TMDB_READ_TOKEN = env(
  ['EXPO_PUBLIC_TMDB_TOKEN', 'FLUX_TMDB_TOKEN'],
  'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJmNmY4NDVmNGMwNTEyODliODA2Y2U1ZmQ1NDM0YWFjMSIsIm5iZiI6MTY4MDcxMTAwNS43NDIsInN1YiI6IjY0MmQ5ZDVkNTgzNjFiMDBiNGMwMGE0NyIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ._OusvvlgAPpHSAbL0UUk-cub5ZIEkRl0lETaseNawaY',
)

export const PEBBLY_DEFAULT_URL = env(
  ['EXPO_PUBLIC_PEBBLY_URL', 'FLUX_PEBBLY_URL'],
  'https://pebbly.swastik.workers.dev',
)

export const PEBBLY_ALLOWED_HOSTS = new Set(
  envList(
    ['EXPO_PUBLIC_PEBBLY_ALLOWED_HOSTS', 'FLUX_PEBBLY_ALLOWED_HOSTS'],
    [PEBBLY_DEFAULT_URL.toLowerCase(), 'https://pebbly-preview.swastik.workers.dev'],
  ),
)

export const CNO_ORIGIN = env(
  ['EXPO_PUBLIC_CNO_ORIGIN', 'FLUX_CNO_ORIGIN'],
  'https://beta.cno.to',
)

export const MOVY_API_BASE = env(
  ['EXPO_PUBLIC_MOVY_API_URL', 'FLUX_MOVY_API_URL'],
  'https://backend.movy.sx/v1',
)

export const INTRODB_SEGMENTS_URL = env(
  ['EXPO_PUBLIC_INTRODB_URL', 'FLUX_INTRODB_URL'],
  'https://api.introdb.app/segments',
)

export const GITHUB_RELEASES_URL = env(
  ['EXPO_PUBLIC_RELEASES_URL', 'FLUX_RELEASES_URL'],
  'https://github.com/Swastikdan/Flux/releases',
)

export const GITHUB_RELEASES_API = env(
  ['EXPO_PUBLIC_RELEASES_API', 'FLUX_RELEASES_API'],
  'https://api.github.com/repos/Swastikdan/Flux/releases',
)

export const DEFAULT_SERVER_PLACEHOLDER = env(
  ['EXPO_PUBLIC_DEFAULT_SERVER', 'FLUX_DEFAULT_SERVER'],
  'https://192.168.1.20:8766',
)

export const NETWORK_TIMEOUTS = {
  tmdbMs: 5_000,
  introdbMs: 5_000,
  pebblyMs: 12_000,
  pebblyCancelMs: 5_000,
  movyMs: 15_000,
} as const

export const CACHE_LIMITS = {
  tmdbMemoryTtlMs: 10 * 60_000,
  tmdbDiskTtlMs: 24 * 60 * 60_000,
  tmdbMemoryEntries: 64,
  tmdbDiskEntries: 96,
  tmdbSingleEntryMaxBytes: 128 * 1024,
  skipMarkerTtlMs: 7 * 24 * 60 * 60_000,
  skipMarkerEntries: 400,
  artworkMaxEntries: 128,
  artworkMaxBytes: 48 * 1024 * 1024,
  artworkMaxConcurrent: 6,
  artworkMaxWaiting: 96,
  ambientMaxEntries: 128,
} as const
