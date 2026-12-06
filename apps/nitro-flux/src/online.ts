import { chooseMatch, entryYear, exactTitle, type ParsedMediaName } from '@flux/media-core'
/**
 * Live TMDB catalog for online mode. The mobile app bundles the same public
 * read token; no Flux server is involved.
 */
import {
  getTitle,
  registerOnlineTitle,
  type Episode,
  type SeasonInfo,
  type Title,
} from '@/data/catalog'
import { readJson, writeJson } from '@/storage'
import { clearPersistedQueries, queryClient, queryKeys } from '@/query'
import { backdropUrl, posterUrl, warmArtwork } from '@/remote-image'
import { FluxLibrary } from 'app-fluxlibrary'

const BASE = 'https://api.themoviedb.org/3'
let metadataLanguage = 'en-US'
let metadataRegion = 'US'

/** Applies the Settings → Metadata choices to TMDB requests. */
export function setMetadataPreferences(language: string, region: string) {
  metadataLanguage = language || 'en-US'
  metadataRegion = region || 'US'
}

export function getMetadataPreferences() {
  return { language: metadataLanguage, region: metadataRegion }
}

const TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJmNmY4NDVmNGMwNTEyODliODA2Y2U1ZmQ1NDM0YWFjMSIsIm5iZiI6MTY4MDcxMTAwNS43NDIsInN1YiI6IjY0MmQ5ZDVkNTgzNjFiMDBiNGMwMGE0NyIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ._OusvvlgAPpHSAbL0UUk-cub5ZIEkRl0lETaseNawaY'
const CACHE_MS = 10 * 60_000

type CacheEntry = { at: number; value: unknown }
const cache = new Map<string, CacheEntry>()
const DETAIL_CACHE_KEY = 'flux.tmdb-details.v1'
let savedMetadata: Record<string, CacheEntry> | undefined
let cacheGeneration = 0
let network: FluxLibrary | undefined
let metadataWrite: ReturnType<typeof setTimeout> | undefined

function metadataCache() {
  return savedMetadata ??= readJson<Record<string, CacheEntry>>(DETAIL_CACHE_KEY, {})
}

function rememberMetadata(path: string, entry: CacheEntry) {
  const latest = metadataCache()
  delete latest[path]
  latest[path] = entry
  const keys = Object.keys(latest)
  for (const key of keys.slice(0, Math.max(0, keys.length - 96))) delete latest[key]
  if (metadataWrite === undefined) {
    metadataWrite = setTimeout(() => {
      metadataWrite = undefined
      writeJson(DETAIL_CACHE_KEY, latest)
    }, 350)
  }
}

const inFlight = new Map<string, Promise<unknown>>()

/** Clears TMDB responses cached in memory; saved library records stay put. */
export function clearOnlineCache() {
  cache.clear()
  cacheGeneration += 1
  clearTimeout(metadataWrite)
  metadataWrite = undefined
  savedMetadata = {}
  writeJson(DETAIL_CACHE_KEY, savedMetadata)
  inFlight.clear()
  homeCache = undefined
  writeJson(HOME_CACHE_KEY, null)
  clearPersistedQueries(['online'])
  clearPersistedQueries(['person'])
}

/** Round-trips a small TMDB request so Settings can verify connectivity. */
export async function testTmdbConnection() {
  await get('/configuration')
}

function get<T>(path: string, persist = false): Promise<T> {
  const pending = inFlight.get(path)
  if (pending) return pending as Promise<T>
  const request = requestTmdb<T>(path, persist).finally(() => {
    if (inFlight.get(path) === request) inFlight.delete(path)
  })
  inFlight.set(path, request)
  return request
}

async function requestTmdb<T>(path: string, persist: boolean, attempts = 2): Promise<T> {
  const saved = persist ? metadataCache()[path] : undefined
  const cached = cache.get(path) ?? saved
  if (cached && Date.now() - cached.at < (saved ? 24 * 60 * 60_000 : CACHE_MS)) return cached.value as T
  if (persist && !(network ??= new FluxLibrary()).isOnline()) {
    if (cached) return cached.value as T
    throw new Error('TMDB is unavailable offline.')
  }
  const generation = cacheGeneration
  let lastError: unknown = null
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    if (attempt) await new Promise<void>((resolve) => setTimeout(() => resolve(), 300 * 2 ** (attempt - 1)))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch(`${BASE}${path}`, {
        headers: { accept: 'application/json', authorization: `Bearer ${TOKEN}` },
        signal: controller.signal,
      })
      if (!response.ok) {
        lastError = new Error(`TMDB returned ${response.status}.`)
        if (response.status >= 500 && attempt < attempts) continue
        throw lastError
      }
      const value = (await response.json()) as T
      if (generation !== cacheGeneration) return value
      const entry = { at: Date.now(), value }
      if (persist) rememberMetadata(path, entry)
      cache.set(path, entry)
      if (cache.size > 64) {
        const oldest = cache.keys().next().value
        if (oldest) cache.delete(oldest)
      }
      return value
    } catch (error) {
      lastError = error
      if (attempt >= attempts) break
    } finally {
      clearTimeout(timer)
    }
  }
  if (saved) return saved.value as T
  throw lastError instanceof Error ? lastError : new Error('TMDB is unreachable.')
}

type TmdbMedia = {
  belongs_to_collection?: { id: number; name: string } | null
  id: number
  media_type?: string
  title?: string
  name?: string
  original_title?: string
  original_name?: string
  release_date?: string
  first_air_date?: string
  next_episode_to_air?: { season_number: number; episode_number: number; name: string; air_date: string }
  poster_path?: string | null
  backdrop_path?: string | null
  overview?: string
  tagline?: string | null
  vote_average?: number
  genre_ids?: number[]
  genres?: { id: number; name: string }[]
  adult?: boolean
  runtime?: number
  episode_run_time?: number[]
  origin_country?: string[]
  seasons?: { season_number: number; episode_count: number; air_date?: string | null }[]
  credits?: {
    cast?: { id?: number; name: string; character?: string; profile_path?: string | null }[]
    crew?: { id?: number; name: string; job?: string }[]
  }
  created_by?: { name: string }[]
  images?: { logos?: { file_path: string; iso_639_1?: string | null }[] }
  videos?: { results?: { site?: string; type?: string; key?: string }[] }
  release_dates?: { results?: { iso_3166_1: string; release_dates: { certification: string }[] }[] }
  content_ratings?: { results?: { iso_3166_1: string; rating: string }[] }
}

function yearOf(date: string | undefined) {
  const year = Number(String(date ?? '').slice(0, 4))
  return Number.isFinite(year) && year > 1800 ? year : null
}

export function onlineId(kind: 'movie' | 'tv', tmdbId: number) {
  return `online-${kind}-${tmdbId}`
}

export function parseOnlineId(id: string): { kind: 'movie' | 'tv'; tmdbId: number } | null {
  const match = /^online-(movie|tv)-(\d+)$/.exec(id)
  if (!match) return null
  const tmdbId = Number(match[2])
  return Number.isSafeInteger(tmdbId) && tmdbId > 0
    ? { kind: match[1] as 'movie' | 'tv', tmdbId }
    : null
}

function mapMedia(media: TmdbMedia, fallback: 'movie' | 'tv'): Title | null {
  const title = toTitle(media, fallback)
  if (!title) return null
  const existing = getTitle(title.id)
  return registerOnlineTitle({
    ...existing,
    ...title,
    tmdbCollection: existing?.tmdbCollection ?? title.tmdbCollection,
    certification: existing?.certification || title.certification,
    runtime: existing?.runtime || title.runtime,
    genres: existing?.genres.length ? existing.genres : title.genres,
    cast: existing?.cast.length ? existing.cast : title.cast,
    castArtwork: existing?.castArtwork ?? title.castArtwork,
    director: existing?.director || title.director,
    country: existing?.country || title.country,
    seasons: existing?.seasons ?? title.seasons,
    logoPath: existing?.logoPath ?? title.logoPath,
    trailer: existing?.trailer ?? title.trailer,
    tagline: existing?.tagline ?? title.tagline,
    onlineDetailsLoaded: existing?.onlineDetailsLoaded,
    onlineEpisodes: existing?.onlineEpisodes,
    onlineSeasonsLoaded: existing?.onlineSeasonsLoaded,
  })
}

function toTitle(media: TmdbMedia, fallback: 'movie' | 'tv'): Title | null {
  const kind = media.media_type === 'tv' || fallback === 'tv' ? 'series' : 'movie'
  const date = media.release_date ?? media.first_air_date
  const name = media.title || media.name || media.original_title || media.original_name
  if (!name) return null
  const title: Title = {
    id: onlineId(kind === 'series' ? 'tv' : 'movie', media.id),
    tmdbId: media.id,
    kind,
    name,
    year: yearOf(date) ?? 0,
    rating: typeof media.vote_average === 'number' ? Math.round(media.vote_average * 10) / 10 : 0,
    certification: '',
    runtime: 0,
    genres: media.genres?.map((genre) => genre.name) ?? [],
    overview: media.overview ?? '',
    posterPath: media.poster_path ?? '',
    director: media.created_by?.map((person) => person.name).join(', ') ?? '',
    cast: media.credits?.cast?.slice(0, 12).map((person) => person.name) ?? [],
    country: media.origin_country?.[0] ?? '',
    addedAt: Date.now(),
    collectionIds: [],
    tmdbCollection: media.belongs_to_collection,
    source: 'online',
    backdropPath: media.backdrop_path ?? undefined,
    releaseDate: date ?? undefined,
  }
  return title
}

function isListable(media: TmdbMedia) {
  if (media.media_type === 'person' || media.adult === true) return false
  const date = media.release_date ?? media.first_air_date
  if (!date) return true
  const today = new Date()
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return date <= key
}

function listTitles(body: { results?: TmdbMedia[] }, fallback: 'movie' | 'tv') {
  return (body.results ?? [])
    .filter(isListable)
    .map((media) => mapMedia(media, fallback))
    .filter((title): title is Title => Boolean(title))
}

function interleave<T>(lists: T[][], limit = 20): T[] {
  const merged: T[] = []
  const longest = Math.max(0, ...lists.map((list) => list.length))
  for (let index = 0; index < longest && merged.length < limit; index += 1) {
    for (const list of lists) {
      const item = list[index]
      if (item != null && merged.length < limit) merged.push(item)
    }
  }
  return merged
}

export type OnlineHomeRow = { key: string; title: string; items: Title[] }

export type OnlineHome = { rows: OnlineHomeRow[]; featured: Title[] }
const HOME_CACHE_KEY = 'flux.online-home.v1'
const HOME_ROW_ORDER = ['trending-day', 'popular', 'top-rated', 'airing-now'] as const
let homeCache: OnlineHome | null | undefined

export function cachedOnlineHome(): OnlineHome | null {
  if (homeCache === undefined) {
    homeCache = readJson<OnlineHome | null>(HOME_CACHE_KEY, null)
    for (const title of homeCache?.rows.flatMap((row) => row.items) ?? []) {
      if (!getTitle(title.id)) registerOnlineTitle(title)
    }
    for (const title of homeCache?.featured ?? []) {
      if (!getTitle(title.id)) registerOnlineTitle(title)
    }
  }
  return homeCache
}

function mergeHomeRows(
  updates: Partial<Record<(typeof HOME_ROW_ORDER)[number], Title[]>>,
  saved: OnlineHome | null,
): OnlineHome {
  const rowTitles: Record<(typeof HOME_ROW_ORDER)[number], string> = {
    'trending-day': 'Trending today',
    popular: 'Popular',
    'top-rated': 'Top rated',
    'airing-now': 'Airing now',
  }
  const mergedRows = HOME_ROW_ORDER.map((key) => {
    const fresh = updates[key]
    if (fresh && fresh.length > 0) return { key, title: rowTitles[key], items: fresh }
    return saved?.rows.find((row) => row.key === key)
  }).filter((row): row is OnlineHomeRow => Boolean(row))
  const trending = updates['trending-day']
  return {
    rows: mergedRows,
    featured: trending && trending.length > 0 ? trending.slice(0, 5) : (saved?.featured ?? []),
  }
}

function saveHomeCache(home: OnlineHome) {
  homeCache = home
  writeJson(HOME_CACHE_KEY, home)
}

export async function fetchOnlineTrending(): Promise<Title[]> {
  const body = await get<{ results?: TmdbMedia[] }>(`/trending/all/day?language=${metadataLanguage}`)
  const trending = listTitles(body, 'movie')
  if (trending.length > 0) {
    saveHomeCache(mergeHomeRows({ 'trending-day': trending }, cachedOnlineHome()))
  }
  return trending
}

export async function fetchOnlineHome(_onProgress?: (home: OnlineHome) => void): Promise<OnlineHome> {
  const updates: Partial<Record<(typeof HOME_ROW_ORDER)[number], Title[]>> = {}
  let successes = 0
  const generation = cacheGeneration

  const trendingPromise = get<{ results?: TmdbMedia[] }>(`/trending/all/day?language=${metadataLanguage}`)
    .then((body) => {
      successes += 1
      updates['trending-day'] = listTitles(body, 'movie')
    }).catch(() => {})

  const popularPromise = Promise.allSettled([
    get<{ results?: TmdbMedia[] }>(`/movie/popular?language=${metadataLanguage}`),
    get<{ results?: TmdbMedia[] }>(`/tv/popular?language=${metadataLanguage}`),
  ]).then(([movies, shows]) => {
    const movieList = movies.status === 'fulfilled' ? listTitles(movies.value, 'movie') : []
    const showList = shows.status === 'fulfilled' ? listTitles(shows.value, 'tv') : []
    if (movies.status === 'fulfilled' || shows.status === 'fulfilled') {
      successes += 1
      updates.popular = interleave([movieList, showList])
    }
  })

  const topRatedPromise = Promise.allSettled([
    get<{ results?: TmdbMedia[] }>(`/movie/top_rated?language=${metadataLanguage}`),
    get<{ results?: TmdbMedia[] }>(`/tv/top_rated?language=${metadataLanguage}`),
  ]).then(([movies, shows]) => {
    const movieList = movies.status === 'fulfilled' ? listTitles(movies.value, 'movie') : []
    const showList = shows.status === 'fulfilled' ? listTitles(shows.value, 'tv') : []
    if (movies.status === 'fulfilled' || shows.status === 'fulfilled') {
      successes += 1
      updates['top-rated'] = interleave([movieList, showList])
    }
  })

  const airingPromise = get<{ results?: TmdbMedia[] }>(`/tv/on_the_air?language=${metadataLanguage}`)
    .then((body) => {
      successes += 1
      updates['airing-now'] = listTitles(body, 'tv')
    }).catch(() => {})

  await Promise.allSettled([trendingPromise, popularPromise, topRatedPromise, airingPromise])
  if (successes === 0) throw new Error('TMDB is unreachable.')

  const merged = mergeHomeRows(updates, cachedOnlineHome())
  const enrichedFeatured = await Promise.all(
    merged.featured.map(async (item, index) => {
      const detailed = await loadOnlineTitle(item.id).catch(() => item)
      const resolved = detailed ?? item
      if (index === 0) {
        const heroArt = resolved.posterPath ? posterUrl(resolved.posterPath) : resolved.backdropPath ? backdropUrl(resolved.backdropPath) : undefined
        await Promise.allSettled([
          heroArt ? warmArtwork(heroArt) : Promise.resolve(),
          resolved.logoPath ? warmArtwork(posterUrl(resolved.logoPath, 'w500')) : Promise.resolve(),
        ])
      }
      return resolved
    }),
  )
  const home: OnlineHome = {
    rows: merged.rows,
    featured: enrichedFeatured,
  }
  if (generation === cacheGeneration) {
    saveHomeCache(home)
    queryClient.setQueryData(queryKeys.onlineHome(metadataLanguage, metadataRegion), home)
  }
  return home
}

export async function searchOnline(query: string, kind?: 'movie' | 'tv'): Promise<Title[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const path = kind === 'movie'
    ? `/search/movie?query=${encodeURIComponent(trimmed)}&include_adult=false&language=${metadataLanguage}&page=1`
    : kind === 'tv'
      ? `/search/tv?query=${encodeURIComponent(trimmed)}&include_adult=false&language=${metadataLanguage}&page=1`
      : `/search/multi?query=${encodeURIComponent(trimmed)}&include_adult=false&language=${metadataLanguage}&page=1`
  const body = await get<{ results?: TmdbMedia[] }>(path)
  return (body.results ?? [])
    .filter((media) => kind ? true : (media.media_type === 'movie' || media.media_type === 'tv'))
    .filter(isListable)
    .map((media) => mapMedia(media, kind ?? (media.media_type === 'tv' ? 'tv' : 'movie')))
    .filter((title): title is Title => Boolean(title))
    .filter((title) => Boolean(title.posterPath || title.backdropPath))
}

export async function findLocalTmdbMatch(kind: 'movie' | 'tv', parsed: ParsedMediaName) {
  let id = parsed.explicitId
  if (!id && parsed.title) {
    const params = new URLSearchParams({ query: parsed.title, include_adult: 'false', language: metadataLanguage })
    if (parsed.year) params.set(kind === 'tv' ? 'first_air_date_year' : 'year', String(parsed.year))
    const body = await get<{ results?: TmdbMedia[] }>(`/search/${kind}?${params}`)
    id = chooseMatch(parsed.year, (body.results ?? []).filter((entry) => !entry.adult).map((entry) => ({
      id: entry.id, year: entryYear(entry), exact: exactTitle(parsed.title, entry),
    })))
  }
  return id ? loadOnlineTitle(onlineId(kind, id)) : null
}

export async function tmdbImdbId(kind: 'movie' | 'tv', id: number) {
  return (await get<{ imdb_id?: string }>(`/${kind}/${id}/external_ids`)).imdb_id
}

/** Fill a list title with full detail, artwork, trailers and TV seasons. */
export async function loadOnlineTitle(id: string): Promise<Title | null> {
  const identity = parseOnlineId(id)
  const existing = getTitle(id)
  if (!identity || (existing && existing.source !== 'online')) return existing ?? null
  const detail = await get<TmdbMedia>(
    `/${identity.kind}/${identity.tmdbId}?append_to_response=images,credits,videos,${identity.kind === 'tv' ? 'content_ratings' : 'release_dates'}&language=${metadataLanguage}&include_image_language=${metadataLanguage.split('-')[0]},null`,
    true,
  )
  const mapped = toTitle({ ...detail, media_type: identity.kind }, identity.kind)
  if (!mapped) return existing ?? null
  const logo = detail.images?.logos?.find((entry) => entry.iso_639_1 === 'en') ?? detail.images?.logos?.[0]
  const trailer = detail.videos?.results?.find((video) => video.site === 'YouTube' && video.type === 'Trailer')
    ?? detail.videos?.results?.find((video) => video.site === 'YouTube')
  const seasons: SeasonInfo[] = identity.kind === 'tv'
    ? (detail.seasons ?? [])
      .filter((season) => season.season_number > 0)
      .map((season) => ({
        number: season.season_number,
        episodes: season.episode_count,
        year: yearOf(season.air_date ?? undefined) ?? mapped.year,
      }))
    : []
  const next = detail.next_episode_to_air
  const certifications = identity.kind === 'tv'
    ? detail.content_ratings?.results
    : detail.release_dates?.results
  const regional = certifications?.find((entry) => entry.iso_3166_1 === metadataRegion) ??
    certifications?.find((entry) => entry.iso_3166_1 === 'US')
  const certification = identity.kind === 'tv'
    ? (regional as { rating?: string } | undefined)?.rating
    : (regional as { release_dates?: { certification: string }[] } | undefined)?.release_dates?.find((entry) => entry.certification)?.certification
  const updated: Title = {
    ...getTitle(id),
    ...mapped,
    certification: certification ?? mapped.certification,
    runtime: detail.runtime ?? detail.episode_run_time?.[0] ?? mapped.runtime,
    tmdbCollection: detail.belongs_to_collection ?? null,
    genres: detail.genres?.map((genre) => genre.name) ?? mapped.genres,
    tagline: detail.tagline?.trim() || existing?.tagline,
    cast: detail.credits?.cast?.slice(0, 16).map((person) => person.name) ?? mapped.cast,
    castArtwork: detail.credits?.cast?.slice(0, 16).map((person) => ({ id: person.id, name: person.name, character: person.character ?? '', profile: person.profile_path ?? null })),
    nextEpisode: next?.air_date && next.season_number > 0 ? { season: next.season_number, episode: next.episode_number, name: next.name, date: next.air_date } : undefined,
    director: identity.kind === 'movie'
      ? (detail.credits?.crew?.find((person) => person.job === 'Director')?.name ?? mapped.director)
      : (detail.created_by?.map((person) => person.name).join(', ') || mapped.director),
    country: detail.origin_country?.[0] ?? mapped.country,
    seasons: seasons.length ? seasons : existing?.seasons,
    logoPath: logo?.file_path,
    trailer: trailer?.key,
    backdropPath: detail.backdrop_path ?? mapped.backdropPath,
    onlineDetailsLoaded: true,
  }
  const registered = registerOnlineTitle(updated)
  queryClient.setQueryData(queryKeys.onlineTitle(id, metadataLanguage, metadataRegion), registered)
  return registered
}

export async function fetchOnlineRecommendations(title: Title, limit = 12): Promise<Title[]> {
  if (!title.tmdbId) return []
  const kind = title.kind === 'series' ? 'tv' : 'movie'
  const path = `/${kind}/${title.tmdbId}`
  const query = `language=${metadataLanguage}&page=1`
  const body = await get<{ results?: TmdbMedia[] }>(`${path}/recommendations?${query}`, true)
  const results = body.results?.length ? body.results :
    (await get<{ results?: TmdbMedia[] }>(`${path}/similar?${query}`, true)).results
  return (results ?? [])
    .filter(isListable)
    .map((media) => mapMedia(media, kind))
    .filter((item): item is Title => Boolean(item))
    .filter((item) => item.tmdbId !== title.tmdbId)
    .slice(0, limit)
}

export async function fetchTmdbSeasonEpisodes(
  tmdbId: number,
  seasonNumber: number,
): Promise<{
  episode: number
  name: string
  overview: string
  runtime?: number
  stillPath?: string
  airDate?: string
}[]> {
  const body = await get<{
    episodes?: {
      episode_number: number
      name: string
      overview?: string
      runtime?: number | null
      still_path?: string | null
      air_date?: string | null
    }[]
  }>(`/tv/${tmdbId}/season/${seasonNumber}?language=${metadataLanguage}`)
  return (body.episodes ?? []).map((entry) => ({
    episode: entry.episode_number,
    name: entry.name || `Episode ${entry.episode_number}`,
    overview: entry.overview ?? '',
    runtime: entry.runtime ?? undefined,
    stillPath: entry.still_path ?? undefined,
    airDate: entry.air_date ?? undefined,
  }))
}

export async function loadOnlineSeason(title: Title, seasonNumber: number): Promise<Episode[]> {
  const identity = parseOnlineId(title.id)
  if (!identity || identity.kind !== 'tv') return []
  const body = await get<{
    episodes?: {
      episode_number: number
      name: string
      overview?: string
      runtime?: number | null
      still_path?: string | null
      air_date?: string | null
    }[]
  }>(`/tv/${identity.tmdbId}/season/${seasonNumber}?language=${metadataLanguage}`, true)
  const episodes: Episode[] = (body.episodes ?? []).map((entry) => ({
    id: `${title.id}-s${seasonNumber}e${entry.episode_number}`,
    titleId: title.id,
    season: seasonNumber,
    episode: entry.episode_number,
    name: entry.name || `Episode ${entry.episode_number}`,
    overview: entry.overview ?? '',
    runtime: entry.runtime ?? title.runtime,
    stillPath: entry.still_path ?? title.posterPath,
    airDate: entry.air_date ?? undefined,
  }))
  const current = getTitle(title.id)
  if (current) {
    registerOnlineTitle({
      ...current,
      onlineEpisodes: { ...current.onlineEpisodes, [seasonNumber]: episodes },
      onlineSeasonsLoaded: [...(current.onlineSeasonsLoaded ?? []), seasonNumber],
    })
  }
  return episodes
}

export type CalendarEpisode = {
  season: number
  episode: number
  name: string
  airDate: string
}

/**
 * Episodes of a show that aired between `from` and `to` (inclusive,
 * `YYYY-MM-DD`). Old seasons are skipped so a long-running show does not
 * trigger dozens of requests.
 */
export type PersonCredit = {
  title: Title
  role: string
  popularity: number
}

export type PersonDetails = {
  id: number
  name: string
  profilePath: string | null
  knownFor: string
  birthday: string
  deathday: string
  placeOfBirth: string
  biography: string
  credits: PersonCredit[]
}

type TmdbPersonCredit = TmdbMedia & {
  character?: string
  job?: string
  popularity?: number
}

type TmdbPerson = {
  id: number
  name?: string
  profile_path?: string | null
  known_for_department?: string | null
  birthday?: string | null
  deathday?: string | null
  place_of_birth?: string | null
  biography?: string | null
  combined_credits?: {
    cast?: TmdbPersonCredit[]
    crew?: TmdbPersonCredit[]
  }
}

export async function loadPersonDetails(person: { id?: number; name: string }): Promise<PersonDetails | null> {
  let personId = person.id
  if (!personId && person.name.trim()) {
    const search = await get<{ results?: { id: number; name?: string }[] }>(
      `/search/person?query=${encodeURIComponent(person.name.trim())}&include_adult=false&language=${metadataLanguage}&page=1`,
      true,
    )
    const needle = person.name.trim().toLowerCase()
    const exact = search.results?.find((entry) => entry.name?.trim().toLowerCase() === needle)
    personId = (exact ?? search.results?.[0])?.id
  }
  if (!personId) return null

  const detail = await get<TmdbPerson>(
    `/person/${personId}?append_to_response=combined_credits&language=${metadataLanguage}`,
    true,
  )
  const seen = new Map<string, PersonCredit>()
  const ingest = (entry: TmdbPersonCredit, role: string) => {
    if (entry.media_type !== 'movie' && entry.media_type !== 'tv') return
    if (!isListable(entry) || (!entry.poster_path && !entry.backdrop_path)) return
    const title = toTitle(entry, entry.media_type)
    if (!title) return
    const key = `${entry.media_type}:${entry.id}`
    const popularity = typeof entry.popularity === 'number' ? entry.popularity : 0
    const existing = seen.get(key)
    if (!existing) {
      seen.set(key, { title, role, popularity })
    } else if (!existing.role && role) {
      existing.role = role
    }
  }

  for (const credit of detail.combined_credits?.cast ?? []) {
    ingest(credit, credit.character?.trim() ?? '')
  }
  for (const credit of detail.combined_credits?.crew ?? []) {
    ingest(credit, credit.job?.trim() ?? '')
  }

  const credits = [...seen.values()]
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 24)

  return {
    id: detail.id,
    name: detail.name || person.name,
    profilePath: detail.profile_path ?? null,
    knownFor: detail.known_for_department ?? '',
    birthday: detail.birthday ?? '',
    deathday: detail.deathday ?? '',
    placeOfBirth: detail.place_of_birth ?? '',
    biography: detail.biography?.trim() ?? '',
    credits,
  }
}

export async function fetchEpisodeCalendar(title: Title, from: string, to: string): Promise<CalendarEpisode[]> {
  const detail = await loadOnlineTitle(title.id) ?? title
  const currentYear = new Date().getFullYear()
  const seasons = (detail.seasons ?? []).filter((season) =>
    season.number > 0 && season.year >= currentYear - 1 && season.year <= currentYear + 1,
  )
  const output: CalendarEpisode[] = []
  await Promise.all(seasons.map(async (season) => {
    const episodes = await loadOnlineSeason(detail, season.number).catch(() => [])
    for (const episode of episodes) {
      if (!episode.airDate || episode.airDate < from || episode.airDate > to) continue
      output.push({
        season: episode.season,
        episode: episode.episode,
        name: episode.name,
        airDate: episode.airDate,
      })
    }
  }))
  return output.sort((a, b) => a.airDate.localeCompare(b.airDate) || a.episode - b.episode)
}
