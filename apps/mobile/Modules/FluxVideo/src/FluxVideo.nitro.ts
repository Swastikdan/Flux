import { Android, iOS } from 'nitro-core'
import type { ListenerSubscription } from 'nitro-ui-renderer'
import type { View } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/FluxVideo'

/** A native AVPlayer / ExoPlayer surface driven from the JS player chrome. */
@iOS({ language: 'swift', implementation: { className: 'HybridFluxVideo' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridFluxVideo' } })
export declare class FluxVideo extends View {
  public constructor()
  /**
   * Load a local file path or remote URL and optionally resume at `startAt`.
   * `headersJson` is a JSON object of HTTP headers for authenticated server streams.
   * The source callback reports readiness, track changes or errors for this load.
   */
  load(source: string, headersJson: string, startAt: number, rate: number, muted: boolean, paused: boolean, onState: (state: string) => void): void
  play(): void
  pause(): void
  /** A negative time ends the preview without moving the video. */
  previewSeek(seconds: number): void
  seekTo(seconds: number): void
  setRate(rate: number): void
  setMuted(muted: boolean): void
  /** Playback loudness from 0 to 100, separate from the system volume. */
  setVolume(percent: number): void
  /** macOS only. Adds and selects a subtitle file or an OpenSubtitles download, which is kept beside a local video. */
  addSubtitle(source: string, language: string): Promise<string>
  /** Locks the host window to landscape while the player is open, then restores it. */
  setFullscreen(landscape: boolean): void
  /** Continue audio when Android dismisses PiP during playback. */
  configureBackgroundPlayback(enabled: boolean, options: string, onEvent: (event: string) => void): void
  releasePlayback(): void
  getTracks(): string
  selectTrack(kind: string, index: number): void
  setZoomEnabled(enabled: boolean): void
  setSubtitlePreview(enabled: boolean): void
  /** Android subtitle distance from the bottom as a percentage of video height. */
  setSubtitlePosition(percent: number): void
  /** Subtitle timing offset in seconds (positive delays subtitles, negative advances them). */
  setSubtitleDelay(seconds: number): void
  /** Android subtitle style preset (`default` follows device settings) and text size percent (100 = device default). */
  setSubtitleStyle(preset: string, sizePercent: number): void
  setSecondarySubtitleStyle(topPercent: number, preset: string, sizePercent: number): void
  /** `cover`, `contain` or `fill`. */
  setResizeMode(mode: string): void
  /** Reports the current position and duration roughly four times per second. */
  addOnProgressListener(listener: (position: number, duration: number) => void): ListenerSubscription
  addOnEndedListener(listener: () => void): ListenerSubscription
}
