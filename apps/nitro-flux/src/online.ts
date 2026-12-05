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
} from './data/catalog'

const BASE = 'https://api.themoviedb.org/3'
const TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJmNmY4NDVmNGMwNTEyODliODA2Y2U1ZmQ1NDM0YWFjMSIsIm5iZiI6MTY4MDcxMTAwNS43NDIsInN1YiI6IjY0MmQ5ZDVkNTgzNjFiMDBiNGMwMGE0NyIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ._OusvvlgAPpHSAbL0UUk-cub5ZIEkRl0lETaseNawaY'
const CACHE_MS = 10 * 60_000

type CacheEntry = { at: number; value: unknown }
const cache = new Map<string, CacheEntry>()

async function get<T>(path: string, attempts = 2): Promise<T> {
  const cached = cache.get(path)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value as T
  let lastError: unknown = null
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    if (attempt) await new Promise<void>((resolve) => setTimeout(() => resolve(), 300 * 2 ** (attempt - 1)))
    try {
      const response = await fetch(`${BASE}${path}`, {
        headers: { accept: 'application/json', authorization: `Bearer ${TOKEN}` },
      })
      if (!response.ok) {
        lastError = new Error(`TMDB returned ${response.status}.`)
        if (response.status >= 500 && attempt < attempts) continue
        throw lastError
      }
      const value = (await response.json()) as T
      cache.set(path, { at: Date.now(), value })
      if (cache.size > 64) {
        const oldest = cache.keys().next().value
        if (oldest) cache.delete(oldest)
      }
      return value
    } catch (error) {
      lastError = error
      if (attempt >= attempts) break
    }
  }
  throw lastError instanceof Error ? lastError : new Error('TMDB is unreachable.')
}

type TmdbMedia = {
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
  vote_average?: number
  genre_ids?: number[]
  genres?: { id: number; name: string }[]
  adult?: boolean
  runtime?: number
  episode_run_time?: number[]
  origin_country?: string[]
  seasons?: { season_number: number; episode_count: number; air_date?: string | null }[]
  credits?: {
    cast?: { name: string; character?: string; profile_path?: string | null }[]
    crew?: { name: string; job?: string }[]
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
    source: 'online',
    backdropPath: media.backdrop_path ?? undefined,
    releaseDate: date ?? undefined,
  }
  return registerOnlineTitle(title)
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

export async function fetchOnlineHome(): Promise<{ rows: OnlineHomeRow[]; featured: Title[] }> {
  const requests = await Promise.allSettled([
    get<{ results?: TmdbMedia[] }>('/trending/all/day'),
    get<{ results?: TmdbMedia[] }>('/movie/popular'),
    get<{ results?: TmdbMedia[] }>('/tv/popular'),
    get<{ results?: TmdbMedia[] }>('/movie/top_rated'),
    get<{ results?: TmdbMedia[] }>('/tv/top_rated'),
    get<{ results?: TmdbMedia[] }>('/tv/on_the_air'),
  ])
  if (requests.every((request) => request.status === 'rejected')) throw new Error('TMDB is unreachable.')
  const value = (index: number) => requests[index]?.status === 'fulfilled'
    ? (requests[index] as PromiseFulfilledResult<{ results?: TmdbMedia[] }>).value
    : { results: [] }
  const trending = listTitles(value(0), 'movie')
  const popular = interleave([listTitles(value(1), 'movie'), listTitles(value(2), 'tv')])
  const topRated = interleave([listTitles(value(3), 'movie'), listTitles(value(4), 'tv')])
  const airing = listTitles(value(5), 'tv')
  const rows: OnlineHomeRow[] = [
    { key: 'trending-day', title: 'Trending today', items: trending },
    { key: 'popular', title: 'Popular', items: popular },
    { key: 'top-rated', title: 'Top rated', items: topRated },
    { key: 'airing-now', title: 'Airing now', items: airing },
  ].filter((row) => row.items.length > 0)
  return { rows, featured: trending.slice(0, 5) }
}

export async function searchOnline(query: string): Promise<Title[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  const body = await get<{ results?: TmdbMedia[] }>(
    `/search/multi?query=${encodeURIComponent(trimmed)}&include_adult=false&language=en-US&page=1`,
  )
  return (body.results ?? [])
    .filter((media) => media.media_type === 'movie' || media.media_type === 'tv')
    .filter(isListable)
    .map((media) => mapMedia(media, media.media_type === 'tv' ? 'tv' : 'movie'))
    .filter((title): title is Title => Boolean(title))
    .filter((title) => Boolean(title.posterPath || title.backdropPath))
}

/** Fill a list title with full detail, artwork, trailers and TV seasons. */
export async function loadOnlineTitle(id: string): Promise<Title | null> {
  const identity = parseOnlineId(id)
  const existing = getTitle(id)
  if (!identity || (existing && existing.source !== 'online')) return existing ?? null
  const detail = await get<TmdbMedia>(
    `/${identity.kind}/${identity.tmdbId}?append_to_response=images,credits,videos,${identity.kind === 'tv' ? 'content_ratings' : 'release_dates'}&include_image_language=en,null`,
  )
  const mapped = mapMedia({ ...detail, media_type: identity.kind }, identity.kind)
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
  const certification = identity.kind === 'tv'
    ? detail.content_ratings?.results?.find((entry) => entry.iso_3166_1 === 'US')?.rating
    : detail.release_dates?.results?.find((entry) => entry.iso_3166_1 === 'US')?.release_dates.find((entry) => entry.certification)?.certification
  const updated: Title = {
    ...existing,
    ...mapped,
    certification: certification ?? mapped.certification,
    runtime: detail.runtime ?? detail.episode_run_time?.[0] ?? mapped.runtime,
    genres: detail.genres?.map((genre) => genre.name) ?? mapped.genres,
    cast: detail.credits?.cast?.slice(0, 12).map((person) => person.name) ?? mapped.cast,
    castArtwork: detail.credits?.cast?.slice(0, 12).map((person) => ({ name: person.name, character: person.character ?? '', profile: person.profile_path ?? null })),
    nextEpisode: next?.air_date && next.season_number > 0 ? { season: next.season_number, episode: next.episode_number, name: next.name, date: next.air_date } : undefined,
    director: identity.kind === 'movie'
      ? (detail.credits?.crew?.find((person) => person.job === 'Director')?.name ?? mapped.director)
      : (detail.created_by?.map((person) => person.name).join(', ') || mapped.director),
    country: detail.origin_country?.[0] ?? mapped.country,
    seasons: seasons.length ? seasons : existing?.seasons,
    logoPath: logo?.file_path,
    trailer: trailer?.key,
    backdropPath: detail.backdrop_path ?? mapped.backdropPath,
  }
  return registerOnlineTitle(updated)
}

export async function fetchOnlineRecommendations(title: Title, limit = 12): Promise<Title[]> {
  const identity = parseOnlineId(title.id)
  if (!identity) return []
  const body = await get<{ results?: TmdbMedia[] }>(
    `/${identity.kind}/${identity.tmdbId}/recommendations?language=en-US&page=1`,
  )
  return (body.results ?? [])
    .filter(isListable)
    .map((media) => mapMedia(media, identity.kind))
    .filter((item): item is Title => Boolean(item))
    .filter((item) => item.id !== title.id)
    .slice(0, limit)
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
    }[]
  }>(`/tv/${identity.tmdbId}/season/${seasonNumber}`)
  const episodes: Episode[] = (body.episodes ?? []).map((entry) => ({
    id: `${title.id}-s${seasonNumber}e${entry.episode_number}`,
    titleId: title.id,
    season: seasonNumber,
    episode: entry.episode_number,
    name: entry.name || `Episode ${entry.episode_number}`,
    overview: entry.overview ?? '',
    runtime: entry.runtime ?? title.runtime,
    stillPath: entry.still_path ?? title.posterPath,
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
