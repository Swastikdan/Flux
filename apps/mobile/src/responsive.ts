import { isMacOS } from 'nitro-ui-desktop'
import { useRootContext } from 'nitro-ui-renderer'
import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { breakpoint, desktopCards, gridMetrics } from '@/layout-metrics'

export { gridColumnsForWidth } from '@/layout-metrics'

export const SidebarWidth = createContext(0)

// NitroUI 0.6.1 exposes resize events on the root controller.
export function useViewSize() {
  const controller = useRootContext()
  const [size, setSize] = useState<{ width: number; height: number }>(() =>
    controller.view.getFrame(),
  )
  useLayoutEffect(() => {
    const update = ({ width, height }: { width: number; height: number }) => {
      if (width > 0 && height > 0)
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        )
    }
    const subscription = controller.addOnSizeChangedListener(update)
    update(controller.view.getFrame())
    return () => subscription.remove()
  }, [controller])
  const width = size.width || 390
  return { width, height: size.height || 844, layout: breakpoint(width) }
}

export function usePosterGrid(kind?: 'grid' | 'poster' | 'wide') {
  const { width } = useViewSize()
  const inset = useContext(SidebarWidth)
  if (kind && isMacOS()) return desktopCards(width, kind)
  if (kind === 'wide') return { cardWidth: 212, columns: 1 }
  return gridMetrics(width, inset)
}

export function desktopHeroHeight(width: number, height: number) {
  return Math.max(360, Math.min(510, Math.round(width * 0.32), Math.round(height * 0.56)))
}

export function useHeroLayout() {
  const { width, height, layout } = useViewSize()
  const available = width - useContext(SidebarWidth)
  const wide = layout !== 'compact'
  return {
    wide,
    heroHeight: isMacOS() ? desktopHeroHeight(available, height) : wide
      ? Math.max(360, Math.min(600, Math.round((available * 9) / 16), Math.round(height * 0.72)))
      : 600,
  }
}
