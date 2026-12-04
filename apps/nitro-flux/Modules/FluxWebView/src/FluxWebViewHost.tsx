import { registerView, viewPropsSetters, type SharedViewProps } from 'nitro-ui-renderer'
import type { FluxWebView } from './FluxWebView.nitro'

interface FluxWebViewHostProps extends SharedViewProps {
  webview: FluxWebView
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    FluxWebView: { view: FluxWebView; props: FluxWebViewHostProps }
  }
}

export const FluxWebViewHost = registerView('FluxWebView', (props) => props.webview, viewPropsSetters)
