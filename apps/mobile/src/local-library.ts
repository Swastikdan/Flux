import { FluxLibrary } from 'app-fluxlibrary'
import { parseMediaName, seasonFolderInfo } from '@flux/media-core'
import type { Collection, Episode, SeasonInfo, Title } from '@/data/catalog'
import { fetchTmdbSeasonEpisodes, findLocalTmdbMatch, loadOnlineTitle, onlineId } from '@/online'

export type LibraryFolderKind = 'movies' | 'tv'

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
  kind?: LibraryFolderKind
  files: LibraryFile[]
}

let scanner: FluxLibrary | null = null

export function nativeLibrary() {
  if (!scanner) scanner = new FluxLibrary()
  return scanner
}

export async function pickLibraryFolder(kind: LibraryFolderKind = 'movies'): Promise<LibraryRoot | null> {
  const library = nativeLibrary()
  const uri = await library.pickFolder()
  if (!uri) return null
  const raw = await library.scanFolder(uri)
  return parseRoot(raw, kind)
}

export async function refreshLibraryFolder(
  uri: string,
  kind: LibraryFolderKind = 'movies',
): Promise<LibraryRoot | null> {
  try {
    const raw = await nativeLibrary().scanFolder(uri)
    return parseRoot(raw, kind)
  } catch {
    return null
  }
}

function parseRoot(raw: string, kind: LibraryFolderKind): LibraryRoot | null {
  try {
    const value = JSON.parse(raw) as Partial<LibraryRoot>
    if (!value.uri || !Array.isArray(value.files)) return null
    return {
      uri: value.uri,
      name: value.name || 'Media folder',
      kind,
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

export function scannedSeriesId(rootUri: string, directory: string) {
  return `local-series-${hashUri(`${rootUri}::${directory}`)}`
}

export function seriesLocation(relativePath: string): { directory: string; season: number | null } {
  const folders = relativePath.split(/[\\/]+/).slice(0, -1).filter(Boolean)
  for (let index = folders.length - 1; index >= 0; index -= 1) {
    const info = seasonFolderInfo(folders[index]!)
    if (info) {
      const directory = folders.slice(0, index).join('/') || info.prefix || ''
      return { directory, season: info.season }
    }
  }
  return { directory: folders.join('/'), season: null }
}

export type EpisodeMetaOverride = {
  name?: string
  overview?: string
  runtime?: number
  stillPath?: string
  airDate?: string
}

/** Metadata chosen in Library report / Media folders → Identify / edit. */
export type LocalMatch = Pick<Title,
  | 'tmdbId'
  | 'kind'
  | 'name'
  | 'year'
  | 'rating'
  | 'certification'
  | 'runtime'
  | 'genres'
  | 'overview'
  | 'posterPath'
  | 'director'
  | 'cast'
  | 'castArtwork'
  | 'country'
  | 'backdropPath'
  | 'logoPath'
  | 'trailer'
  | 'releaseDate'
  | 'tmdbCollection'
> & {
  seasons?: SeasonInfo[]
  episodeMeta?: Record<number, Record<number, EpisodeMetaOverride>>
  season?: number
  episode?: number
}

function* buildTvTitle(
  seriesId: string,
  root: LibraryRoot,
  directory: string,
  files: LibraryFile[],
  matches: Record<string, LocalMatch>,
): Generator<undefined, Title> {
  const seriesMatch = matches[seriesId]
  const firstFile = files[0]
  const firstParsed = firstFile ? parseMediaName(firstFile.relativePath || firstFile.name, 'tv', root.name) : undefined
  const folderLeaf = directory ? directory.split('/').at(-1) : root.name
  const fallbackName = seriesMatch?.name
    || firstParsed?.title
    || folderLeaf
    || root.name
  const fallbackYear = seriesMatch?.year ?? firstParsed?.year ?? 0
  const episodesBySeason: Record<number, Episode[]> = {}

  let latest = 0
  for (const [index, file] of files.entries()) {
    const parsed = index === 0 && firstParsed ? firstParsed : parseMediaName(file.relativePath || file.name, 'tv', root.name)
    const fileMatch = matches[scannedTitleId(file.uri)]
    const epSeason = fileMatch?.season ?? parsed.season ?? 1
    const epNumber = fileMatch?.episode ?? parsed.episode ?? (index + 1)
    const meta = seriesMatch?.episodeMeta?.[epSeason]?.[epNumber]
    const episode: Episode = {
      id: `${seriesId}-s${epSeason}e${epNumber}-${hashUri(file.uri)}`,
      titleId: seriesId,
      season: epSeason,
      episode: epNumber,
      name: meta?.name || parsed.episodeTitle || `Episode ${epNumber}`,
      overview: meta?.overview || `${file.name}${file.relativePath ? ` · ${file.relativePath}` : ''}`,
      runtime: meta?.runtime || seriesMatch?.runtime || 0,
      stillPath: meta?.stillPath || seriesMatch?.posterPath || '',
      airDate: meta?.airDate,
      filePath: file.uri,
    }
    const list = episodesBySeason[epSeason] ?? []
    list.push(episode)
    episodesBySeason[epSeason] = list
    latest = Math.max(latest, file.modifiedAt || 0)
    yield undefined
  }

  const seasons: SeasonInfo[] = Object.keys(episodesBySeason)
    .map(Number)
    .sort((a, b) => a - b)
    .map((seasonNumber) => {
      episodesBySeason[seasonNumber]!.sort((a, b) => a.episode - b.episode || a.name.localeCompare(b.name))
      const matchedSeason = seriesMatch?.seasons?.find((entry) => entry.number === seasonNumber)
      return {
        number: seasonNumber,
        episodes: episodesBySeason[seasonNumber]!.length,
        year: matchedSeason?.year ?? fallbackYear,
      }
    })

  const base: Title = {
    id: seriesId,
    tmdbId: 0,
    kind: 'series',
    name: fallbackName,
    year: fallbackYear,
    rating: 0,
    certification: '',
    runtime: 0,
    genres: [],
    overview: `Scanned from ${root.name}${directory ? `/${directory}` : ''} · ${files.length} ${files.length === 1 ? 'episode' : 'episodes'}.`,
    posterPath: '',
    director: '',
    cast: [],
    country: '',
    addedAt: latest || Date.now(),
    collectionIds: [],
    source: 'local',
    localFolder: { rootUri: root.uri, directory },
    seasons,
    onlineEpisodes: episodesBySeason,
  }
  if (!seriesMatch) return base
  const { seasons: _s, episodeMeta: _e, season: _sn, episode: _ep, ...matchRest } = seriesMatch
  return {
    ...base,
    ...matchRest,
    id: seriesId,
    kind: 'series',
    source: 'local',
    localFolder: base.localFolder,
    seasons,
    onlineEpisodes: episodesBySeason,
  }
}

export function createScannedTitles(roots: LibraryRoot[], matches: Record<string, LocalMatch> = {}): Title[] {
  const titles: Title[] = []
  for (const title of iterateScannedTitles(roots, matches)) {
    if (title) titles.push(title)
  }
  return titles
}

export function* iterateScannedTitles(roots: LibraryRoot[], matches: Record<string, LocalMatch>): Generator<Title | undefined> {
  for (const root of roots) {
    if (root.kind === 'tv') {
      const groups = new Map<string, LibraryFile[]>()
      for (const file of root.files) {
        const { directory } = seriesLocation(file.relativePath || file.name)
        const existing = groups.get(directory) ?? []
        existing.push(file)
        groups.set(directory, existing)
        yield undefined
      }
      for (const [directory, files] of groups.entries()) {
        const seriesId = scannedSeriesId(root.uri, directory)
        const title = yield* buildTvTitle(seriesId, root, directory, files, matches)
        yield title
      }
      continue
    }

    for (const file of root.files) {
      const parsed = parseMediaName(file.relativePath || file.name, 'movies', root.name)
      const id = scannedTitleId(file.uri)
      const match = matches[id]
      const { directory } = seriesLocation(file.relativePath || file.name)
      const base: Title = {
        id,
        tmdbId: 0,
        kind: 'movie',
        name: parsed.title || file.name.replace(/\.[^.]+$/, ''),
        year: parsed.year ?? 0,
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
        localFolder: { rootUri: root.uri, directory },
      }
      if (!match) {
        yield base
        continue
      }
      if (match.kind === 'series') {
        const epSeason = match.season ?? parsed.season ?? 1
        const epNumber = match.episode ?? parsed.episode ?? 1
        const meta = match.episodeMeta?.[epSeason]?.[epNumber]
        const episode: Episode = {
          id: `${id}-s${epSeason}e${epNumber}`,
          titleId: id,
          season: epSeason,
          episode: epNumber,
          name: meta?.name || parsed.episodeTitle || `Episode ${epNumber}`,
          overview: meta?.overview || base.overview,
          runtime: meta?.runtime || match.runtime || 0,
          stillPath: meta?.stillPath || match.posterPath || '',
          airDate: meta?.airDate,
          filePath: file.uri,
        }
        const { seasons: _s, episodeMeta: _e, season: _sn, episode: _ep, ...matchRest } = match
        yield {
          ...base,
          ...matchRest,
          id,
          kind: 'series',
          source: 'local',
          filePath: file.uri,
          localFolder: base.localFolder,
          seasons: [{ number: epSeason, episodes: 1, year: match.year || base.year }],
          onlineEpisodes: { [epSeason]: [episode] },
        }
        continue
      }
      const { seasons: _s, episodeMeta: _e, season: _sn, episode: _ep, ...matchRest } = match
      yield { ...base, ...matchRest, id, source: 'local', filePath: file.uri, localFolder: base.localFolder }
    }
  }
}

export function matchFrom(
  title: Title,
  kind: 'movie' | 'series',
  episodeMeta?: Record<number, Record<number, EpisodeMetaOverride>>,
): LocalMatch {
  return {
    tmdbId: title.tmdbId,
    kind,
    name: title.name,
    year: title.year,
    rating: title.rating,
    certification: title.certification,
    runtime: title.runtime,
    genres: title.genres,
    overview: title.overview,
    posterPath: title.posterPath,
    director: title.director,
    cast: title.cast,
    castArtwork: title.castArtwork,
    country: title.country,
    backdropPath: title.backdropPath,
    logoPath: title.logoPath,
    trailer: title.trailer,
    releaseDate: title.releaseDate,
    seasons: title.seasons,
    tmdbCollection: title.tmdbCollection,
    episodeMeta,
  }
}

export async function matchScannedRoots(roots: LibraryRoot[], existing: Record<string, LocalMatch>) {
  const pending = createScannedTitles(roots).filter((title) => {
    const saved = existing[title.id]
    return !saved || (saved.kind === 'movie' && saved.tmdbId && saved.tmdbCollection === undefined)
  })
  const byRoot = new Map(roots.map((root) => [root.uri, {
    name: root.name, files: new Map(root.files.map((file) => [file.uri, file])),
  }]))
  const matched: Record<string, LocalMatch> = {}
  for (let offset = 0; offset < pending.length; offset += 4) {
    const results = await Promise.allSettled(pending.slice(offset, offset + 4).map(async (title) => {
      const saved = existing[title.id]
      if (saved) {
        const detail = await loadOnlineTitle(onlineId('movie', saved.tmdbId))
        if (detail) matched[title.id] = { ...saved, tmdbCollection: detail.tmdbCollection ?? null }
        return
      }
      const root = byRoot.get(title.localFolder?.rootUri ?? '')
      const uri = title.filePath ?? Object.values(title.onlineEpisodes ?? {})[0]?.[0]?.filePath
      const file = uri ? root?.files.get(uri) : undefined
      if (!root || !file) return
      const kind = title.kind === 'series' ? 'tv' : 'movies'
      const parsed = parseMediaName(file.relativePath || file.name, kind, root.name)
      const detail = await findLocalTmdbMatch(kind === 'tv' ? 'tv' : 'movie', parsed)
      if (!detail) return
      const episodeMeta: NonNullable<LocalMatch['episodeMeta']> = {}
      for (const season of title.seasons ?? []) {
        const episodes = await fetchTmdbSeasonEpisodes(detail.tmdbId, season.number).catch(() => [])
        episodeMeta[season.number] = Object.fromEntries(episodes.map((episode) => [episode.episode, episode]))
      }
      matched[title.id] = matchFrom(detail, title.kind, episodeMeta)
    }))
    // Stop after a wholly failed batch. Files are still available locally and the next scan can retry.
    if (results.every((result) => result.status === 'rejected')) break
  }
  return matched
}

export function mergeScannedMatches(current: Record<string, LocalMatch>, identified: Record<string, LocalMatch>) {
  const next = { ...current }
  for (const [id, match] of Object.entries(identified)) {
    const saved = current[id]
    if (!saved) next[id] = match
    else if (saved.tmdbId === match.tmdbId && saved.kind === 'movie' && saved.tmdbCollection === undefined) {
      next[id] = { ...saved, tmdbCollection: match.tmdbCollection ?? null }
    }
  }
  return next
}

export function tmdbCollections(titles: Title[]): Collection[] {
  const years = new Map(titles.map((title) => [title.id, title.year]))
  const grouped = new Map<number, Collection>()
  for (const title of titles) {
    const metadata = title.tmdbCollection
    if (!metadata || title.kind !== 'movie') continue
    let collection = grouped.get(metadata.id)
    if (!collection) {
      collection = { id: `tmdb-${metadata.id}`, name: metadata.name, overview: '', titleIds: [] }
      grouped.set(metadata.id, collection)
    }
    collection.titleIds.push(title.id)
  }
  return Array.from(grouped.values(), (collection) => ({
    ...collection,
    titleIds: collection.titleIds.sort((a, b) =>
      (years.get(a) ?? 0) - (years.get(b) ?? 0)),
  })).filter((collection) => collection.titleIds.length > 1)
}
