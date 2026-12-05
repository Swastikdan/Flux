import type { Title } from './data/catalog'

export function playbackSource(title: Title | undefined): string | undefined {
  return title?.source === 'local' ? title.filePath : undefined
}
