import { openWebURL } from '@/links'

export function openTrailer(key: string) {
  return openWebURL(`https://www.youtube.com/watch?v=${encodeURIComponent(key)}`)
}
