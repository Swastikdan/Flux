import type { Title } from '@/data/catalog'
import type { WatchMood, WatchStatus } from '@/watchlist'

export type Candidate = {
  title: Title
  status: WatchStatus | null
  reaction: WatchMood | null
  pebblyPick: boolean
}

export const groupings = ['Watch status', 'Genre', 'Rating', 'Language', 'Runtime'] as const
export type Grouping = (typeof groupings)[number]

const statuses = {
  'watch-later': 'Watch later',
  watching: 'Watching',
  done: 'Watched',
  dropped: 'Dropped',
}

function groups({ title, status }: Candidate, by: Grouping): string[] {
  switch (by) {
    case 'Genre':
      return title.genres
    case 'Rating':
      return title.rating > 0
        ? [title.rating >= 8 ? '8+' : title.rating >= 6 ? '6 to 7.9' : 'Below 6']
        : []
    case 'Language':
      return title.originalLanguage ? [title.originalLanguage.toUpperCase()] : []
    case 'Runtime':
      return title.runtime > 0
        ? [
            title.runtime <= 45
              ? 'Up to 45 min'
              : title.runtime <= 90
                ? '46–90 min'
                : title.runtime <= 120
                  ? '91–120 min'
                  : 'Over 120 min',
          ]
        : []
    case 'Watch status':
      return [status ? statuses[status] : 'Unwatched']
  }
}

export function smartCollections(candidates: Candidate[], by: Grouping) {
  const result = new Map<string, Title[]>()
  for (const candidate of candidates) {
    for (const group of new Set(groups(candidate, by))) {
      const items = result.get(group) ?? []
      items.push(candidate.title)
      result.set(group, items)
    }
  }
  return result
}

// Match Pebbly's discovery moods even when offline.
const moodGenres = {
  'Any mood': [],
  Cozy: ['Comedy', 'Family'],
  Tense: ['Thriller', 'Mystery'],
  Dark: ['Horror', 'Crime'],
  Romantic: ['Romance'],
  'Fast paced': ['Action', 'Action & Adventure'],
} satisfies Record<string, string[]>
export type Mood = keyof typeof moodGenres
export const moods = Object.keys(moodGenres) as Mood[]

export function recommend(candidates: Candidate[], mood: Mood, minutes: number) {
  const taste = new Map<string, number>()
  for (const { title, reaction, status } of candidates) {
    const weight =
      reaction === 'loved'
        ? 3
        : reaction === 'liked'
          ? 2
          : reaction === 'not-for-me' || status === 'dropped'
            ? -2
            : status === 'done'
              ? 1
              : 0
    for (const genre of title.genres) {
      taste.set(genre, (taste.get(genre) ?? 0) + weight)
    }
  }
  const genres: string[] = moodGenres[mood]
  return candidates
    .flatMap(({ title, status, reaction, pebblyPick }) => {
      if (status === 'done' || status === 'dropped' || reaction === 'not-for-me') return []
      if (minutes && !(title.runtime > 0 && title.runtime <= minutes)) return []
      if (genres.length && !title.genres.some((genre) => genres.includes(genre))) return []
      const affinity = title.genres.reduce((score, genre) => score + (taste.get(genre) ?? 0), 0)
      return [
        {
          title,
          score: title.rating / 10 + (pebblyPick ? 1 : 0) + Math.max(-3, Math.min(3, affinity)),
          label: pebblyPick
            ? 'Pebbly Picks'
            : title.runtime > 0
              ? `${title.runtime} min`
              : undefined,
        },
      ]
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
}
