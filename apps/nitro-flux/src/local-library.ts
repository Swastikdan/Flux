import { FluxLibrary } from 'app-fluxlibrary'
import type { Title } from './data/catalog'

export type LibraryFile = {
  uri: string
  name: string
  relativePath: string
  size: number
  modifiedAt: number
}

export type LibraryRoot = {
  uri: string
  name: string
  files: LibraryFile[]
}

let scanner: FluxLibrary | null = null

function nativeLibrary() {
  if (!scanner) scanner = new FluxLibrary()
  return scanner
}

export async function pickLibraryFolder(): Promise<LibraryRoot | null> {
  const library = nativeLibrary()
  const uri = await library.pickFolder()
  if (!uri) return null
  const raw = await library.scanFolder(uri)
  return parseRoot(raw)
}

export async function refreshLibraryFolder(uri: string): Promise<LibraryRoot | null> {
  try {
    const raw = await nativeLibrary().scanFolder(uri)
    return parseRoot(raw)
  } catch {
    return null
  }
}

function parseRoot(raw: string): LibraryRoot | null {
  try {
    const value = JSON.parse(raw) as Partial<LibraryRoot>
    if (!value.uri || !Array.isArray(value.files)) return null
    return {
      uri: value.uri,
      name: value.name || 'Media folder',
      files: value.files.filter((file): file is LibraryFile =>
        Boolean(file && typeof file.uri === 'string' && typeof file.name === 'string'),
      ),
    }
  } catch {
    return null
  }
}

function hashUri(uri: string) {
  let hash = 2166136261
  for (let index = 0; index < uri.length; index += 1) {
    hash ^= uri.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function scannedTitleId(uri: string) {
  return `local-file-${hashUri(uri)}`
}

export function createScannedTitles(roots: LibraryRoot[]): Title[] {
  const titles: Title[] = []
  for (const root of roots) {
    for (const file of root.files) {
      const clean = file.name
        .replace(/\.[^.]+$/, '')
        .replace(/[._]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      const yearMatch = clean.match(/\b(19|20)\d{2}\b/)
      const year = yearMatch ? Number(yearMatch[0]) : 0
      const name = clean || file.name
      titles.push({
        id: scannedTitleId(file.uri),
        tmdbId: 0,
        kind: 'movie',
        name,
        year,
        rating: 0,
        certification: '',
        runtime: 0,
        genres: [],
        overview: `Scanned from ${root.name}${file.relativePath ? ` · ${file.relativePath}` : ''}.`,
        posterPath: '',
        director: '',
        cast: [],
        country: '',
        addedAt: file.modifiedAt || Date.now(),
        collectionIds: [],
        source: 'local',
        filePath: file.uri,
      })
    }
  }
  return titles
}
