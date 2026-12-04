import { parseOnlineId } from './online'

/** The same public Vidy embed used by the Flux mobile online player. */
export function vidyEmbedUrl(id: string, season: number, episode: number): string | null {
  const identity = parseOnlineId(id)
  if (!identity) return null
  const path = identity.kind === 'tv'
    ? `/tv/${identity.tmdbId}/${Math.max(1, season)}/${Math.max(1, episode)}`
    : `/movie/${identity.tmdbId}`
  const query = new URLSearchParams({
    autoplay: 'true',
    color: 'FCFCFC',
  })
  if (identity.kind === 'tv') {
    query.set('nextEpisode', 'true')
    query.set('episodeSelector', 'true')
    query.set('autoplayNextEpisode', 'true')
  }
  return `https://www.vidy.st${path}?${query}`
}
