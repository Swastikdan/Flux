import checkIcon from '@/assets/icons/check.svg'
import clockIcon from '@/assets/icons/clock.svg'
import closeIcon from '@/assets/icons/close.svg'
import eyeIcon from '@/assets/icons/eye.svg'

export type WatchStatus = 'watch-later' | 'watching' | 'done' | 'dropped'

export type WatchStatusOption = {
  value: WatchStatus
  label: string
  icon: typeof checkIcon
  seriesOnly?: boolean
}

// Mirrors the statuses Pebbly stores for a watch item.
export const watchStatusOptions: WatchStatusOption[] = [
  { value: 'watch-later', label: 'Watch Later', icon: clockIcon },
  { value: 'watching', label: 'Watching', icon: eyeIcon },
  { value: 'done', label: 'Watched', icon: checkIcon },
  { value: 'dropped', label: 'Dropped', icon: closeIcon, seriesOnly: true },
]

export function isWatchStatus(value: unknown): value is WatchStatus {
  return value === 'watch-later' || value === 'watching' || value === 'done' || value === 'dropped'
}

export function watchStatusOption(status: WatchStatus): WatchStatusOption {
  return watchStatusOptions.find((option) => option.value === status) ?? watchStatusOptions[0]!
}
