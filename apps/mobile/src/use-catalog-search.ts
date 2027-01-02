import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { FamilyLevel } from '@/family'
import { catalogQuery } from '@/online'

export function useCatalogSearch(
  input: string,
  enabled: boolean,
  familyLevel: FamilyLevel,
  kind?: 'movie' | 'tv',
) {
  const term = input.trim()
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    if (!term) {
      setDebounced('')
      return
    }
    const timer = setTimeout(() => setDebounced(term), 280)
    return () => clearTimeout(timer)
  }, [term])

  const settled = term === debounced
  const catalog = useQuery({
    ...catalogQuery(familyLevel, debounced, kind),
    // An empty search shows Trending only in the main search screen.
    enabled: enabled && settled && (!kind || Boolean(term)),
  })
  return { catalog, debounced, settled }
}
