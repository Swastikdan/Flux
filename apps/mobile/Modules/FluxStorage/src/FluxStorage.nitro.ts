import { Android, iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/FluxStorage'

/** Small JSON/string store for preferences, progress and library state. */
@iOS({ language: 'swift', implementation: { className: 'HybridFluxStorage' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridFluxStorage' } })
export declare class FluxStorage extends HybridObject {
  static openPreview(html: string, options: string, listener: (event: string) => void): void
  static openWebURL(url: string): void
  static isForeground(): boolean
  /** True in the Android TV build. */
  static isTelevision(): boolean
  /** Receives TV remote keys before the focused control. Return `true` to keep the key from it. */
  static setRemoteListener(listener?: (key: string) => boolean): void
  static checkUiUpdate(): void
  static restartForUpdate(automatic: boolean): void
  static confirmUiUpdate(): void
  static setUiUpdateListener(listener?: (snapshot: string) => void): void
  static setActivityListener(listener?: (visible: boolean) => void): void
  static setMotionListener(listener?: (enabled: boolean) => void): void
  static read(key: string): string
  static write(key: string, value: string): void
  static remove(key: string): void
}
