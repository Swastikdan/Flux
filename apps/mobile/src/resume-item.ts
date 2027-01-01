import type { RailItem } from '@/components/CatalogRow'
import { episodeName, type Title } from '@/data/catalog'
import type { Progress } from '@/state'

/** The Continue Watching card for a title's saved progress. */
export function resumeItem(title: Title, entry: Progress, hideEpisodeName: boolean): RailItem {
  const { season, episode, position, duration } = entry
  const ratio = duration > 0 ? position / duration : 0
  const inEpisode = title.kind === 'series' && Boolean(season && episode)
  const name = inEpisode && !hideEpisodeName ? episodeName(title, season!, episode!) : undefined
  return {
    title,
    label: inEpisode
      ? `S${season} E${episode}${name === undefined ? '' : ' · ' + name}`
      : title.year
        ? `Movie · ${title.year}`
        : 'Movie',
    progress: ratio,
    remaining: ratio < 0.95 ? duration - position : undefined,
    episodeName: name,
    action: 'play',
    season,
    episode,
  }
}
