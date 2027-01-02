import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { createContext, useCallback, useContext } from 'react'
import type { RootStackParamList, SettingsPage } from '@/navigation'

/** Desktop and tablets keep every settings page beside one sidebar. Phones have no such view, so this is null. */
export const SettingsNavContext = createContext<{
  page: SettingsPage
  select: (page: SettingsPage) => void
} | null>(null)

/** Pages opened from another page instead of the sidebar. */
export const settingsParents: Partial<Record<SettingsPage, SettingsPage>> = {
  appearance: 'general',
  homeLayout: 'general',
  scan: 'folders',
  storage: 'folders',
  recovery: 'folders',
  licenses: 'about',
}

const phoneScreens = {
  storage: 'Storage',
  recovery: 'LibraryRecovery',
  server: 'ServerConnect',
} as const

/** Opens a settings page from anywhere: in the sidebar view on desktop, as its own screen on phones. */
export function useOpenSettings() {
  const desktopNav = useContext(SettingsNavContext)
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const select = desktopNav?.select
  return useCallback(
    (page: SettingsPage) => {
      if (select) {
        select(page)
        navigation.popTo('Tabs')
      } else if (page === 'storage' || page === 'recovery' || page === 'server')
        navigation.navigate(phoneScreens[page])
      else navigation.push('SettingsPage', { page })
    },
    [navigation, select],
  )
}
