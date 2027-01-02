import { useQuery } from '@tanstack/react-query'
import { CatalogRow, type RailItem } from '@/components/CatalogRow'
import { dateFromOffset, getTitle, registerOnlineTitle, type Title } from '@/data/catalog'
import { useLabs } from '@/labs'
import { loadPersonDetails } from '@/online'
import { queryKeys } from '@/query'
import { useApp } from '@/state'

export function ReleaseRows({
  open,
  onLongPress,
  active,
}: {
  open: (title: Title) => void
  onLongPress: (item: RailItem) => void
  active: boolean
}) {
  const { people } = useLabs()
  const { online, isHidden, isFamilyAllowed, preferences } = useApp()
  const available = active && online && preferences.metadataEnabled
  const upcoming = useQuery({
    queryKey: queryKeys.following(
      preferences.metadataLanguage,
      preferences.familyRegion,
      dateFromOffset(0),
      people,
    ),
    enabled: available && people.length > 0,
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
  const next = upcoming.data?.filter(visible)
  if (!preferences.metadataEnabled || !next?.length) return null
  return (
    <CatalogRow
      title="From people you follow"
      items={next}
      onOpen={(title) => {
        if (!getTitle(title.id)) registerOnlineTitle(title)
        open(title)
      }}
      onLongPress={(item) => {
        if (!getTitle(item.title.id)) registerOnlineTitle(item.title)
        onLongPress(item)
      }}
    />
  )
}
