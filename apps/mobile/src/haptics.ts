import { nativeLibrary } from '@/local-library'

export type HapticStyle =
  | 'selection'
  | 'light'
  | 'medium'
  | 'longPress'
  | 'toggleOn'
  | 'toggleOff'
  | 'success'
  | 'error'

/** Fires subtle platform-native haptic feedback without throwing if unavailable. */
export function triggerHaptic(style: HapticStyle = 'light') {
  try {
    nativeLibrary().haptic(style)
  } catch {
    // Graceful no-op when native feedback is unavailable.
  }
}
