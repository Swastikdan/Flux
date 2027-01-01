import { createContext, useContext, useEffect } from 'react'

export type DesktopHeaderState = {
  backAction?: { current: (() => void) | undefined }
  overlay: boolean
  title: string
  /** Set inside a settings pane: nested pages title the pane instead of the window. */
  setPaneHeader?: (header: { title: string; onBack: () => void } | null) => void
  setOverlay: (overlay: boolean) => void
  setTitle: (title: string) => void
}

export const DesktopHeaderContext = createContext<DesktopHeaderState>({
  overlay: false,
  title: '',
  setOverlay: () => {},
  setTitle: () => {},
})

export function useDesktopHeader(options?: { title?: string; overlay?: boolean }) {
  const ctx = useContext(DesktopHeaderContext)
  const title = options?.title
  const overlay = options?.overlay
  useEffect(() => {
    if (title !== undefined) ctx.setTitle(title)
  }, [ctx.setTitle, title])
  useEffect(() => {
    if (overlay !== undefined) ctx.setOverlay(overlay)
    return () => {
      if (overlay !== undefined) ctx.setOverlay(false)
    }
  }, [ctx.setOverlay, overlay])
  return ctx
}
