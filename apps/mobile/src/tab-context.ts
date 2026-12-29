import { Platform } from 'nitro-ui-core'
import type { ScrollEvent } from 'nitro-ui-renderer'
import { createDockScroll } from '@/dock-scroll'
import { createContext, useContext, useCallback, useLayoutEffect, useMemo } from 'react'

export const tabBarScale = Platform.OS === 'android' ? 1.1 : 1
export const tabBarHeight = Math.round(56 * tabBarScale)

export type AppTab = 'home' | 'libraries' | 'search' | 'settings'

export const TabSwitcherContext = createContext<{
  activeTab: AppTab
  showTab: (tab: AppTab) => void
  setDockHidden?: (hidden: boolean) => void
}>({
  activeTab: 'home',
  showTab: () => {},
})

export function useTabSwitcher() {
  return useContext(TabSwitcherContext)
}

// Only the active tab's vertical content controls the dock. Keep tracking the
// offset of mounted background lists so returning to one starts at its real position.
export function useDockScroll(tab: AppTab, resetKey = '') {
  const { activeTab, setDockHidden } = useTabSwitcher()
  const tracker = useMemo(() => createDockScroll(), [resetKey])
  useLayoutEffect(() => {
    if (activeTab === tab && setDockHidden) return tracker.activate(setDockHidden)
  }, [activeTab, tab, setDockHidden, tracker])
  return useCallback((event: ScrollEvent) => tracker.scroll(event.contentOffset.y), [tracker])
}
