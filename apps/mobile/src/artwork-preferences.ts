import { useLabs } from '@/labs'

export function usePreferredArtwork(id?: string) {
  const { enabled, artwork } = useLabs()
  return (enabled.artwork && id && artwork?.[id]) || {}
}

type Artwork = NonNullable<ReturnType<typeof useLabs>['artwork']>

export function toggleArtwork(
  artwork: Artwork = {},
  titleId: string,
  field: 'posterPath' | 'backdropPath',
  path: string,
) {
  const updated = { ...artwork }
  const next = { ...artwork[titleId] }
  if (next[field] === path) delete next[field]
  else next[field] = path
  if (next.posterPath || next.backdropPath) updated[titleId] = next
  else delete updated[titleId]
  return updated
}
