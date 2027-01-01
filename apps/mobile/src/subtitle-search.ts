import {
  languageIdentity,
  mediaLanguageName,
  parseSubtitleResults,
  type SubtitleSearchResult,
} from '@flux/media-core'
import type { Title } from '@/data/catalog'
import { tmdbImdbId } from '@/online'

export type SubtitleTarget = { title: Title; season: number; episode: number }
export type SubtitleGroup = { language: string; results: SubtitleSearchResult[] }

/** OpenSubtitles matches for one video, grouped by language with the preferred one and English first. */
export async function searchSubtitles(
  { title, season, episode }: SubtitleTarget,
  preferred: string,
  signal: AbortSignal,
): Promise<SubtitleGroup[]> {
  const series = title.kind === 'series'
  const imdb = await tmdbImdbId(series ? 'tv' : 'movie', title.tmdbId)
  if (!imdb) return []
  const path = series ? `series/${imdb}:${season}:${episode}` : `movie/${imdb}`
  const response = await fetch(`https://opensubtitles-v3.strem.io/subtitles/${path}.json`, { signal })
  if (!response.ok) throw new Error('OpenSubtitles is not available right now.')
  const groups = new Map<string, SubtitleSearchResult[]>()
  for (const result of parseSubtitleResults(await response.json(), { limit: 0 })) {
    const language = mediaLanguageName(result.language) ?? result.language.toUpperCase()
    const group = groups.get(language)
    if (group) group.push(result)
    else groups.set(language, [result])
  }
  const first = mediaLanguageName(preferred) ?? preferred
  // Languages without a name here arrive as bare codes and go last.
  const rank = (language: string) =>
    language === first ? 0 : language === 'English' ? 1 : /^[A-Z]{2,3}$/.test(language) ? 3 : 2
  return [...groups]
    .map(([language, results]) => ({ language, results }))
    .sort((a, b) => rank(a.language) - rank(b.language) || a.language.localeCompare(b.language))
}

export function subtitleLanguageCode(language: string) {
  return languageIdentity(language) ?? language
}
