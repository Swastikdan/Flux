import { View } from 'nitro-ui-renderer'
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react'

type ShowOverlay = (id: string, node: ReactNode | null) => void

const OverlayContext = createContext<ShowOverlay | null>(null)

/** Renders its children above the whole window instead of inside the pane that opened them. */
export function DesktopOverlay({ children }: { children: ReactNode }) {
  const show = useContext(OverlayContext)
  const id = useId()
  useLayoutEffect(() => {
    show?.(id, children)
  }, [children, id, show])
  useLayoutEffect(() => () => show?.(id, null), [id, show])
  return show ? null : <>{children}</>
}

const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const

function OverlayLayers({ store, children }: { store: OverlayStore; children: ReactNode }) {
  const [overlays, setOverlays] = useState(store.overlays)
  useLayoutEffect(() => {
    store.changed = () => setOverlays(new Map(store.overlays))
    store.changed()
    return () => {
      store.changed = undefined
    }
  }, [store])
  return (
    <>
      {/* AppKit hands wheel events a view ignores to the siblings beneath it, so a backdrop alone can't hold the page still. */}
      <View isUserInteractionEnabled={overlays.size === 0} layout={{ flex: 1, minHeight: 0 }}>
        {children}
      </View>
      {overlays.size ? (
        <View layout={fill}>
          {[...overlays].map(([id, node]) => (
            <Fragment key={id}>{node}</Fragment>
          ))}
        </View>
      ) : null}
    </>
  )
}

type OverlayStore = { overlays: Map<string, ReactNode>; changed?: () => void }

export function DesktopOverlayHost({ children }: { children: ReactNode }) {
  const [store] = useState<OverlayStore>(() => ({ overlays: new Map() }))
  const show = useCallback<ShowOverlay>(
    (id, node) => {
      if (node === null) {
        if (!store.overlays.delete(id)) return
      } else store.overlays.set(id, node)
      store.changed?.()
    },
    [store],
  )
  return (
    <OverlayContext.Provider value={show}>
      <OverlayLayers store={store}>{children}</OverlayLayers>
    </OverlayContext.Provider>
  )
}
