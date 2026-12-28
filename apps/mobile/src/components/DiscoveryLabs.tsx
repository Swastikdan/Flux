import { useQueries } from '@tanstack/react-query'
import { View } from 'nitro-ui-renderer'
import { useMemo, useState } from 'react'
import { Button } from '@/components/Buttons'
import { CatalogRow } from '@/components/CatalogRow'
import { Text } from '@/components/Text'
import { mediaKey, type Title, uniqueTitles } from '@/data/catalog'
import {
  type Candidate,
  type Grouping,
  groupings,
  type Mood,
  moods,
  recommend,
  smartCollections,
} from '@/discovery'
import { useLabEnabled } from '@/labs'
import { metrics } from '@/layout-metrics'
import { loadOnlineTitle, onlineId } from '@/online'
import { queryKeys } from '@/query'
import { useApp, usePlaybackProgress } from '@/state'

type Props = { open: (title: Title) => void; suggestions?: Title[] }

export function DiscoveryLabs(props: Props) {
  const collections = useLabEnabled('collections')
  const picks = useLabEnabled('recommend')
  return collections || picks ? (
    <Discovery {...props} collections={collections} picks={picks} />
  ) : null
}

function Discovery({
  open,
  suggestions,
  collections,
  picks,
}: Props & { collections: boolean; picks: boolean }) {
  const { libraryCatalog, customCollections, isHidden, isFamilyAllowed, watchStatusFor, moodFor } =
    useApp()
  const { progressFor } = usePlaybackProgress()
  const saved = useMemo(() => {
    const pebbly = new Set(
      customCollections.filter((list) => list.readonly).flatMap((list) => list.titleIds),
    )
    return libraryCatalog
      .filter((title) => !isHidden(title.id) && isFamilyAllowed(title))
      .map((title): Candidate => {
        const entry = progressFor(title.id)
        let status = watchStatusFor(title.id)
        if (
          title.kind === 'movie' &&
          (title.serverWatch?.played ||
            (entry && entry.duration > 0 && entry.position / entry.duration >= 0.95))
        )
          status = 'done'
        else if (entry && entry.position > 0 && (!status || status === 'watch-later'))
          status = 'watching'
        return { title, status, reaction: moodFor(title.id), pebblyPick: pebbly.has(title.id) }
      })
  }, [
    libraryCatalog,
    customCollections,
    isHidden,
    isFamilyAllowed,
    watchStatusFor,
    moodFor,
    progressFor,
  ])

  const pool = useMemo(() => {
    if (!picks || !suggestions?.length) return saved
    const seen = new Set(saved.map((item) => mediaKey(item.title)))
    const extra = uniqueTitles(suggestions).filter(
      (title) => !seen.has(mediaKey(title)) && !isHidden(title.id) && isFamilyAllowed(title),
    )
    return saved.concat(
      extra.map((title) => ({
        title,
        status: watchStatusFor(title.id),
        reaction: moodFor(title.id),
        pebblyPick: false,
      })),
    )
  }, [picks, suggestions, saved, isHidden, isFamilyAllowed, watchStatusFor, moodFor])

  return (
    <>
      {picks ? <Picks open={open} candidates={pool} /> : null}
      {collections ? <Collections open={open} candidates={saved} /> : null}
    </>
  )
}

type SectionProps = Props & { candidates: Candidate[] }
const controls = { paddingHorizontal: metrics.gutter, gap: 10, marginBottom: 10 }
const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 }

function Choice<T extends string>({
  value,
  options,
  select,
}: {
  value: T
  options: readonly T[]
  select: (option: T) => void
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <View layout={{ alignItems: 'flex-start', maxWidth: '100%', gap: 6 }}>
      <Button
        size="compact"
        variant="tonal"
        label={value + (expanded ? '  ▴' : '  ▾')}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <View layout={row}>
          {options.map((option) => (
            <Button
              key={option}
              label={option}
              size="compact"
              variant={option === value ? 'primary' : 'outline'}
              onPress={() => {
                select(option)
                setExpanded(false)
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}

// Pebbly watchlist snapshots and TMDB list responses can omit runtime, genres,
// or language. Load a bounded set only when a selected filter needs them.
function useDetails(candidates: Candidate[], needs: (title: Title) => boolean) {
  const { online, preferences } = useApp()
  const ids = preferences.metadataEnabled
    ? candidates
        .filter(({ title }) => title.tmdbId > 0 && needs(title))
        .slice(0, 8)
        .map(({ title }) => onlineId(title.kind === 'series' ? 'tv' : 'movie', title.tmdbId))
    : []
  const queries = useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.onlineTitle(id, preferences.metadataLanguage, preferences.metadataRegion),
      queryFn: () => loadOnlineTitle(id),
      enabled: online,
      retry: false,
    })),
  })
  const details = new Map<string, Title>()
  for (const { data } of queries) if (data) details.set(mediaKey(data), data)
  const enriched = !details.size
    ? candidates
    : candidates.map((item) => {
        const { title } = item
        const data = details.get(mediaKey(title))
        return !data
          ? item
          : {
              ...item,
              title: {
                ...title,
                genres: title.genres.length ? title.genres : data.genres,
                runtime: title.runtime || data.runtime,
                originalLanguage: title.originalLanguage || data.originalLanguage,
              },
            }
      })
  return { enriched, loading: queries.some((query) => query.isFetching) }
}

function Collections({ open, candidates }: SectionProps) {
  const [by, setBy] = useState<Grouping>('Watch status')
  const [group, setGroup] = useState('')
  const { enriched, loading } = useDetails(
    candidates,
    (title) =>
      (by === 'Genre' && !title.genres.length) ||
      (by === 'Language' && !title.originalLanguage) ||
      (by === 'Runtime' && !title.runtime),
  )
  const groups = useMemo(() => smartCollections(enriched, by), [enriched, by])
  const options = [...groups.keys()].sort()
  const selected = groups.has(group) ? group : (options[0] ?? '')
  const items = (groups.get(selected) ?? []).map((title) => ({ title }))
  return (
    <>
      <View layout={controls}>
        <Text weight="bold" fontSize={16}>
          Smart collections
        </Text>
        <View layout={row}>
          <Choice
            value={by}
            options={groupings}
            select={(next) => {
              setBy(next)
              setGroup('')
            }}
          />
          {selected ? <Choice value={selected} options={options} select={setGroup} /> : null}
        </View>
        {!items.length ? (
          <Text tone="muted">
            {loading ? 'Loading details…' : 'No saved titles with this information.'}
          </Text>
        ) : null}
      </View>
      {items.length ? (
        <CatalogRow title={`${selected} · ${items.length}`} items={items} onOpen={open} />
      ) : null}
    </>
  )
}

const durations = ['Any length', '30 min', '45 min', '60 min', '90 min', '120 min', '150 min']
function Picks({ open, candidates }: SectionProps) {
  const [mood, setMood] = useState<Mood>('Any mood')
  const [length, setLength] = useState('Any length')
  const minutes = parseInt(length, 10) || 0
  const { enriched, loading } = useDetails(
    candidates,
    (title) => (mood !== 'Any mood' && !title.genres.length) || (minutes > 0 && !title.runtime),
  )
  const items = useMemo(() => recommend(enriched, mood, minutes), [enriched, mood, minutes])
  return (
    <>
      <View layout={controls}>
        <Text weight="bold" fontSize={16}>
          What should I watch?
        </Text>
        <View layout={row}>
          <Choice value={mood} options={moods} select={setMood} />
          <Choice value={length} options={durations} select={setLength} />
        </View>
        {!items.length ? (
          <Text tone="muted">
            {loading ? 'Loading details…' : 'No matches. Try another mood or a longer time.'}
          </Text>
        ) : null}
      </View>
      {items.length ? <CatalogRow title="Top picks" items={items} onOpen={open} /> : null}
    </>
  )
}
