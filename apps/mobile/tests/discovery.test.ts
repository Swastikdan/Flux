import { expect, test } from 'bun:test'
import type { Title } from '@/data/catalog'
import { type Candidate, recommend, smartCollections } from '@/discovery'

function candidate(id: string, fields: Partial<Title> = {}): Candidate {
  return {
    title: { id, genres: [], rating: 7, runtime: 90, ...fields } as Title,
    status: null,
    reaction: null,
    pebblyPick: false,
  }
}

test('smart collections use available metadata, retain multiple genres, and regroup after watchlist sync', () => {
  const saved = candidate('saved', { genres: ['Crime', 'Comedy'], originalLanguage: 'hi' })
  const missing = candidate('unmatched', { runtime: 0, rating: 0 })
  const library = [saved, missing]
  expect([...smartCollections(library, 'Genre').keys()]).toEqual(['Crime', 'Comedy'])
  expect([...smartCollections(library, 'Language').keys()]).toEqual(['HI'])
  expect(smartCollections(library, 'Runtime').get('46–90 min')).toEqual([saved.title])
  expect(smartCollections(library, 'Rating').get('6 to 7.9')).toEqual([saved.title])
  expect(smartCollections(library, 'Watch status').get('Unwatched')).toHaveLength(2)
  saved.status = 'done'
  expect(smartCollections(library, 'Watch status').get('Watched')).toEqual([saved.title])
})

test('recommendations respect time, mood, Pebbly picks, reactions, and completed titles', () => {
  const cozy = { genres: ['Comedy'] }
  const history = { ...candidate('past', cozy), status: 'done', reaction: 'loved' } as const
  const picks: Candidate[] = [
    history,
    candidate('wrong mood', { genres: ['Crime'] }),
    candidate('too long', { ...cozy, runtime: 91 }),
    candidate('unknown duration', { ...cozy, runtime: 0 }),
    { ...candidate('unwanted', cozy), reaction: 'not-for-me' },
    candidate('family', { genres: ['Family'], rating: 9 }),
    candidate('liked genre', cozy),
    { ...candidate('pebbly', cozy), pebblyPick: true },
  ]
  expect(recommend(picks, 'Cozy', 90).map((item) => item.title.id)).toEqual([
    'pebbly',
    'liked genre',
    'family',
  ])
  expect(recommend(picks, 'Dark', 0).map((item) => item.title.id)).toEqual(['wrong mood'])
})
