import { useQuery } from '@tanstack/react-query'
import type { Title } from '@/data/catalog'
import { canPreview } from '@/pebbly'
import { useApp } from '@/state'

/** Whether the linked Pebbly account may play titles that aren't in the library. */
export function usePreviewAccess(enabled = true) {
  const { online, pebbly } = useApp()
  const active = Boolean(enabled && online && pebbly.token)
  const query = useQuery({
    queryKey: ['pebbly', 'preview-access', pebbly.url, pebbly.token],
    queryFn: () => canPreview(pebbly.url, pebbly.token),
    enabled: active,
    retry: false,
  })
  return { allowed: active && query.data === true, pending: active && query.isPending }
}

export function isReleased(title: Title) {
  return !title.releaseDate || title.releaseDate <= new Date().toISOString().slice(0, 10)
}
