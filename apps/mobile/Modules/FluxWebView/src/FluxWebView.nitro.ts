import { Android, iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/FluxWebView'

/** Native WKWebView / Android WebView for the online Vidy player. */
@iOS({ language: 'swift', implementation: { className: 'HybridFluxWebView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridFluxWebView' } })
export declare class FluxWebView extends View {
  public constructor()
  load(html: string, url: string, onEvent: (event: string) => void): void
  setFullscreen(landscape: boolean): void
  releasePlayback(): void
}
