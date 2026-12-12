import { createContext, useContext } from 'react'

export type AppTab = 'home' | 'libraries' | 'search' | 'settings'

export const TabSwitcherContext = createContext<{
  activeTab: AppTab
  showTab: (tab: AppTab) => void
}>({
  activeTab: 'home',
  showTab: () => {},
})

export function useTabSwitcher() {
  return useContext(TabSwitcherContext)
}
