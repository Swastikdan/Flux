import type { Title } from './data/catalog'

/**
 * A real H.264 sample so the native player can be exercised before a local
 * folder is connected. Local files replace this URL once they are scanned.
 */
export const DEMO_VIDEO = 'https://media.w3.org/2010/05/sintel/trailer.mp4'

export function playbackSource(title: Title | undefined): string | undefined {
  if (!title) return undefined
  return title.filePath ?? DEMO_VIDEO
}
