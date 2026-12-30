import {
  type LibraryFolderKind,
  type LibraryRoot,
  type LocalMatch,
  scannedSeriesId,
  scannedTitleId,
  seriesLocation,
} from '@/local-library'
import { isRecord } from '@/storage'

type Folder = { name: string; uri: string; kind: LibraryFolderKind }

// Only accept TMDB asset paths. A backup must never imply permission to fetch an arbitrary URL.
const artwork = (value: unknown) =>
  typeof value === 'string' && /^\/[\w.-]+\.(jpg|jpeg|png|webp|svg)$/i.test(value) ? value : ''
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []

function numbered<T>(value: unknown, read: (entry: Record<string, unknown>) => T) {
  const result: Record<number, T> = {}
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (/^\d{1,6}$/.test(key) && isRecord(entry)) result[Number(key)] = read(entry)
    }
  }
  return result
}

// Local matches get spread onto playable titles. Rebuild them explicitly in both directions
// so even nested episode data cannot introduce a playback URI or server credentials.
function metadata(value: unknown): LocalMatch | undefined {
  if (
    !isRecord(value) ||
    !text(value.name) ||
    (value.kind !== 'movie' && value.kind !== 'series') ||
    !Number.isSafeInteger(value.tmdbId) ||
    !Array.isArray(value.genres) ||
    !Array.isArray(value.cast)
  )
    return
  const collection = value.tmdbCollection
  return {
    kind: value.kind,
    tmdbId: number(value.tmdbId),
    name: text(value.name),
    year: number(value.year),
    rating: number(value.rating),
    runtime: number(value.runtime),
    certification: text(value.certification),
    certificationRegion: text(value.certificationRegion),
    overview: text(value.overview),
    director: text(value.director),
    country: text(value.country),
    originalLanguage: text(value.originalLanguage),
    releaseDate: text(value.releaseDate),
    posterPath: artwork(value.posterPath),
    backdropPath: artwork(value.backdropPath),
    logoPath: artwork(value.logoPath),
    genres: strings(value.genres),
    cast: strings(value.cast),
    castArtwork: Array.isArray(value.castArtwork)
      ? value.castArtwork.filter(isRecord).map((person) => ({
          id: number(person.id) || undefined,
          name: text(person.name),
          character: text(person.character),
          profile: artwork(person.profile) || null,
        }))
      : undefined,
    tmdbCollection: isRecord(collection)
      ? { id: number(collection.id), name: text(collection.name) }
      : collection === null
        ? null
        : undefined,
    season: typeof value.season === 'number' ? number(value.season) : undefined,
    episode: typeof value.episode === 'number' ? number(value.episode) : undefined,
    seasons: Array.isArray(value.seasons)
      ? value.seasons.filter(isRecord).map((s) => ({
          number: number(s.number),
          episodes: number(s.episodes),
          year: number(s.year),
        }))
      : undefined,
    episodeMeta: value.episodeMeta
      ? numbered(value.episodeMeta, (season) =>
          numbered(season, (episode) => ({
            name: text(episode.name),
            overview: text(episode.overview),
            runtime: number(episode.runtime),
            stillPath: artwork(episode.stillPath),
            airDate: text(episode.airDate),
          })),
        )
      : undefined,
  }
}

// MediaStore IDs may be reassigned after a reinstall. Only freshly queried files provide
// playback URIs, and only an exact identity match allows their cached metadata to be reused.
function* locations(roots: LibraryRoot[]) {
  for (const root of roots) {
    const kind = root.kind ?? 'movies'
    const device = root.uri.startsWith('device:')
    for (const file of root.files) {
      const path = device ? file.originalPath : file.relativePath
      const source = device ? file.volume : root.uri
      if (!path || !source || !(file.size > 0 && file.modifiedAt > 0)) continue
      const location = JSON.stringify([kind, source, path, file.size, file.modifiedAt])
      const ids = [scannedTitleId(file.uri)]
      if (kind === 'tv')
        ids.push(scannedSeriesId(root.uri, seriesLocation(file.relativePath).directory))
      yield { location, ids }
    }
  }
}

export function serializeLibraryBackup(roots: LibraryRoot[], matches: Record<string, LocalMatch>) {
  const folders: Folder[] = []
  let device = false
  for (const root of roots) {
    if (root.uri.startsWith('device:')) device = true
    else folders.push({ uri: root.uri, name: root.name, kind: root.kind ?? 'movies' })
  }
  const index: Record<string, string[]> = {}
  const saved: Record<string, LocalMatch> = {}
  for (const { location, ids } of locations(roots)) {
    index[location] = ids
    for (const id of ids) {
      if (saved[id]) continue
      const match = metadata(matches[id])
      if (match) saved[id] = match
    }
  }
  return JSON.stringify({
    format: 'flux-library-v1',
    device,
    folders,
    locations: index,
    matches: saved,
  })
}

export function parseLibraryBackup(raw: string) {
  const data: unknown = JSON.parse(raw)
  if (
    !isRecord(data) ||
    data.format !== 'flux-library-v1' ||
    typeof data.device !== 'boolean' ||
    !Array.isArray(data.folders) ||
    !isRecord(data.locations) ||
    !isRecord(data.matches)
  ) {
    throw new Error('Choose a Flux library backup.')
  }
  const folders: Folder[] = []
  for (const folder of data.folders) {
    if (
      !isRecord(folder) ||
      typeof folder.uri !== 'string' ||
      !folder.uri.startsWith('content://') ||
      typeof folder.name !== 'string' ||
      (folder.kind !== 'tv' && folder.kind !== 'movies')
    ) {
      throw new Error('Invalid backup folder.')
    }
    folders.push({ uri: folder.uri, name: folder.name, kind: folder.kind })
  }
  const matches: Record<string, LocalMatch> = {}
  for (const [id, value] of Object.entries(data.matches)) {
    if (!/^local-(file|series)-[a-z0-9]+$/.test(id)) continue
    const match = metadata(value)
    if (match) matches[id] = match
  }
  return { folders, device: data.device, locations: data.locations, matches }
}

export function restoreLibraryMatches(
  backup: ReturnType<typeof parseLibraryBackup>,
  roots: LibraryRoot[],
) {
  const restored: Record<string, LocalMatch> = {}
  for (const { location, ids } of locations(roots)) {
    const saved = backup.locations[location]
    if (!Array.isArray(saved)) continue
    ids.forEach((id, index) => {
      const oldId: unknown = saved[index]
      if (
        typeof oldId !== 'string' ||
        !oldId.startsWith(index === 0 ? 'local-file-' : 'local-series-')
      )
        return
      const match = backup.matches[oldId]
      if (match) restored[id] = match
    })
  }
  return restored
}
