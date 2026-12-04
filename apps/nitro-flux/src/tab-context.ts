import { createContext, useContext } from 'react'

export type AppTab = 'home' | 'libraries' | 'search' | 'settings'

export const TabSwitcherContext = createContext<{ showTab: (tab: AppTab) => void }>({
  showTab: () => {},
})

export function useTabSwitcher() {
  return useContext(TabSwitcherContext)
}
