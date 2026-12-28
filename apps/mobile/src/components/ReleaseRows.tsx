import { useState } from 'react'
import { View } from 'nitro-ui-renderer'
import { SettingsRow } from '@/components/Settings'
import { metrics } from '@/layout-metrics'
import { useQuery } from '@tanstack/react-query'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { dateFromOffset, getTitle, registerOnlineTitle, type Title } from '@/data/catalog'
import { useLabs } from '@/labs'
import { fetchEpisodeCalendar, loadOnlineTitle, loadPersonDetails, onlineId } from '@/online'
import { useApp } from '@/state'

async function recentRelease(id: string): Promise<RailItem | undefined> {
  const local = getTitle(id)
  const source = local?.tmdbId
    ? onlineId(local.kind === 'movie' ? 'movie' : 'tv', local.tmdbId)
    : id
  const detail = await loadOnlineTitle(source)
  if (!detail) return
  const title = local ?? detail
  const from = dateFromOffset(-6)
  const today = dateFromOffset(0)
  if (title.kind === 'movie') {
    if (detail.releaseDate && detail.releaseDate >= from && detail.releaseDate <= today)
      return { title, label: detail.releaseDate }
    return
  }
  const latest = (await fetchEpisodeCalendar(detail, from, today)).at(-1)
  if (latest) return { title, label: `S${latest.season} E${latest.episode} · ${latest.airDate}` }
}

export function ReleaseRows({ open, active }: { open: (title: Title) => void; active: boolean }) {
  const [dismissed, setDismissed] = useState('')
  const { enabled, people } = useLabs()
  const { watchlist, online, isHidden, isFamilyAllowed, preferences } = useApp()
  const available = active && online && preferences.metadataEnabled
  const scope = [preferences.metadataLanguage, preferences.familyRegion, dateFromOffset(0)]
  const releases = useQuery({
    queryKey: ['recent-releases', ...scope, watchlist],
    enabled: available && !!enabled.releases && watchlist.length > 0,
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
    queryFn: async ({ signal }) => {
      const rows: RailItem[] = []
      for (let i = 0; i < watchlist.length && !signal.aborted; i += 3) {
        const items = await Promise.all(
          watchlist.slice(i, i + 3).map((id) => recentRelease(id).catch(() => undefined)),
        )
        for (const item of items) if (item) rows.push(item)
      }
      return rows
    },
  })
  const upcoming = useQuery({
    queryKey: ['following', ...scope, people],
    enabled: available && !!enabled.follow && people.length > 0,
    staleTime: 60 * 60_000,
    queryFn: async ({ signal }) => {
      const titles = new Map<string, RailItem>()
      for (const person of people) {
        if (signal.aborted) break
        const details = await loadPersonDetails(person, true).catch(() => null)
        for (const { title } of details?.credits ?? [])
          titles.set(title.id, { title, label: person.name })
      }
      return [...titles.values()].sort((a, b) =>
        (a.title.releaseDate ?? '').localeCompare(b.title.releaseDate ?? ''),
      )
    },
  })
  const visible = ({ title }: RailItem) => !isHidden(title.id) && isFamilyAllowed(title)
  const recent = enabled.releases ? releases.data?.filter(visible) : undefined
  const next = enabled.follow ? upcoming.data?.filter(visible) : undefined
  const alertKey = recent
    ?.map((item) => item.title.id + ':' + item.label)
    .sort()
    .join(',')
  if (!preferences.metadataEnabled) return null
  return (
    <>
      {recent?.length && alertKey && alertKey !== dismissed ? (
        <View layout={{ paddingHorizontal: metrics.gutter, marginBottom: 12 }}>
          <SettingsRow
            title={recent.length === 1 ? recent[0]!.title.name : `${recent.length} new releases`}
            subtitle={
              recent.length === 1
                ? 'New on your watchlist · ' + recent[0]!.label
                : 'From your watchlist this week'
            }
            value="Dismiss"
            onPress={() => setDismissed(alertKey)}
          />
        </View>
      ) : null}
      {recent?.length ? (
        <CatalogRow title="New this week on your watchlist" items={recent} onOpen={open} />
      ) : null}
      {next?.length ? (
        <CatalogRow
          title="Coming soon from people you follow"
          items={next}
          onOpen={(title) => {
            if (!getTitle(title.id)) registerOnlineTitle(title)
            open(title)
          }}
        />
      ) : null}
    </>
  )
}
