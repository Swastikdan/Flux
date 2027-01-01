import type { Title } from '@/data/catalog'

/** What `RustImport.swift` saves on the first launch after the Rust Mac app, as file addresses. */
export type RustImport = {
  progress: { uri: string; position: number; duration: number }[]
  watchlist: string[]
  hidden: string[]
  collections: { name: string; files: string[] }[]
}

export const RUST_IMPORT_KEY = 'flux.rust-import.v1'

// Both apps describe the same file, but percent escapes and accents can be written in two ways.
function fileKey(uri: string) {
  try {
    return decodeURIComponent(uri).normalize()
  } catch {
    return uri
  }
}

/** Finds the scanned title for every imported file. Files on a drive that isn't connected wait in `rest`. */
export function matchRustImport(titles: Title[], data: RustImport) {
  const files = new Map<string, { id: string; season?: number; episode?: number }>()
  for (const title of titles) {
    if (title.filePath) files.set(fileKey(title.filePath), { id: title.id })
    for (const episode of Object.values(title.onlineEpisodes ?? {}).flat()) {
      if (!episode.filePath) continue
      const { season, episode: number } = episode
      files.set(fileKey(episode.filePath), { id: title.id, season, episode: number })
    }
  }
  const find = (uri: string) => files.get(fileKey(uri))
  const ids = (uris: string[]) => [...new Set(uris.flatMap((uri) => find(uri)?.id ?? []))]
  const missing = (uris: string[]) => uris.filter((uri) => !find(uri))
  const rest: RustImport = {
    progress: data.progress.filter((entry) => !find(entry.uri)),
    watchlist: missing(data.watchlist),
    hidden: missing(data.hidden),
    collections: data.collections
      .map(({ name, files }) => ({ name, files: missing(files) }))
      .filter((collection) => collection.files.length),
  }
  return {
    progress: data.progress.flatMap(({ uri, position, duration }) => {
      const match = find(uri)
      if (!match) return []
      const { id, ...episode } = match
      return [{ id, progress: { position, duration, ...episode } }]
    }),
    watchlist: ids(data.watchlist),
    hidden: ids(data.hidden),
    collections: data.collections.map(({ name, files }) => ({
      id: `rust-${name}`,
      name,
      titleIds: ids(files),
    })),
    rest: Object.values(rest).some((list) => list.length) ? rest : undefined,
  }
}
