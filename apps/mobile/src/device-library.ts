import { parseMediaName, seasonFolderInfo } from '@flux/media-core'
import type { LibraryFile, LibraryRoot } from '@/local-library'

export type DeviceFile = LibraryFile & { volume: string; durationMs: number }
type Classification = { kind: 'tv' | 'movies'; relativePath: string } | null

function numberedFolder(file: DeviceFile) {
  if (!/^\d{1,3}\.[a-z0-9]+$/i.test(file.name)) return ''
  const parent = file.relativePath.split('/').slice(0, -1).join('/')
  if (
    !parent ||
    /^(downloads?|movies|videos?|telegram|camera|dcim)$/i.test(parent.split('/').at(-1) ?? '')
  )
    return ''
  return `${file.volume}:${parent}`
}

function classify(file: DeviceFile, numbered: boolean): Classification {
  const path = file.relativePath
  if (
    /(^|\/)(DCIM|Camera|Screen[ _-]?Recordings?|Screenshots|WhatsApp Video)(\/|$)/i.test(path) ||
    /^(VID|PXL|IMG|MVIMG|Screen[ _-]?record(?:ing)?)[-_ .]?\d/i.test(file.name)
  )
    return null
  if (
    /^\d{1,3}\./.test(file.name) &&
    !numbered &&
    !path
      .split('/')
      .slice(0, -1)
      .some((segment) => seasonFolderInfo(segment))
  )
    return null
  const media = parseMediaName(path, 'auto')
  if (media.season != null && media.title) {
    // Give unrelated shows sharing Downloads separate virtual directories.
    const show = media.title + (media.year ? ` (${media.year})` : '')
    return { kind: 'tv', relativePath: `${show}/Season ${media.season}/${file.name}` }
  }
  if (numbered) {
    const folder = path.split('/').at(-2)
    return { kind: 'tv', relativePath: `${folder}/Season 1/${file.name}` }
  }
  const movie = parseMediaName(file.name, 'movies')
  const folder = path.split('/').at(-2) ?? ''
  const datedFolder = /\b(?:19|20)\d{2}\b/.test(folder)
  if (
    movie.year ||
    datedFolder ||
    movie.explicitId ||
    file.durationMs >= 60 * 60 * 1000 ||
    /^(movies|films)$/i.test(folder)
  ) {
    return { kind: 'movies', relativePath: datedFolder && !movie.year ? path : file.name }
  }
  return null
}

function manualPath(uri: string) {
  try {
    const id = decodeURIComponent(uri.split('/document/')[1] ?? '')
    return id.replace(/^primary:/i, 'external_primary:').toLowerCase()
  } catch {
    return ''
  }
}

export async function organizeVideos(
  files: DeviceFile[],
  manual: LibraryRoot[],
  cache: Map<string, { key: string; result: Classification }>,
) {
  const covered = new Set(manual.flatMap((root) => root.files.map((file) => manualPath(file.uri))))
  const coveredUris = new Set(manual.flatMap((root) => root.files.map((file) => file.uri)))
  const movies: LibraryRoot = {
    name: 'Device movies',
    uri: 'device:movies',
    kind: 'movies',
    files: [],
  }
  const tv: LibraryRoot = { name: 'Device shows', uri: 'device:tv', kind: 'tv', files: [] }
  const other: DeviceFile[] = []
  const next = new Map<string, { key: string; result: Classification }>()
  const counts = new Map<string, number>()
  for (const file of files) {
    const folder = numberedFolder(file)
    if (folder) counts.set(folder, (counts.get(folder) ?? 0) + 1)
  }
  let deadline = Date.now() + 5
  for (const file of files) {
    if (Date.now() >= deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      deadline = Date.now() + 5
    }
    if (coveredUris.has(file.uri)) continue
    if (covered.has(`${file.volume}:${file.relativePath}`.toLowerCase())) continue
    const numbered = (counts.get(numberedFolder(file)) ?? 0) > 1
    const key = JSON.stringify([
      numbered,
      file.relativePath,
      file.size,
      file.modifiedAt,
      file.durationMs,
    ])
    const old = cache.get(file.uri)
    const entry = old?.key === key ? old : { key, result: classify(file, numbered) }
    next.set(file.uri, entry)
    const result = entry.result
    if (!result) other.push(file)
    else
      (result.kind === 'movies' ? movies : tv).files.push({
        ...file,
        originalPath: file.relativePath,
        relativePath: result.relativePath,
      })
  }
  return { roots: [movies, tv].filter((root) => root.files.length), other, cache: next }
}
