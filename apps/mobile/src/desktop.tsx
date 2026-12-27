import {
  DesktopMenu,
  SourceList,
  isMacOS,
  useDesktopInteraction,
  type MenuItem,
} from 'nitro-ui-desktop'
import { useNavigation } from 'nitro-ui-navigation'
import type { ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, type RefObject } from 'react'
import type { AppTab } from '@/tab-context'

export const desktop = isMacOS()

const sidebarItems = [
  { id: 'home', label: 'Home', symbolName: 'house' },
  { id: 'libraries', label: 'Library', symbolName: 'books.vertical' },
  { id: 'search', label: 'Search', symbolName: 'magnifyingglass' },
  { id: 'settings', label: 'Settings', symbolName: 'gearshape' },
] satisfies { id: AppTab; label: string; symbolName: string }[]

export function DesktopSidebar({
  active,
  onSelect,
}: {
  active: AppTab
  onSelect: (tab: AppTab) => void
}) {
  return (
    <SourceList
      layout={{ flex: 1 }}
      items={sidebarItems}
      selectedId={active}
      accessibilityLabel="Flux navigation"
      onSelect={(id) => {
        const item = sidebarItems.find((entry) => entry.id === id)
        if (item) onSelect(item.id)
      }}
    />
  )
}

export function usePlayerPointer(frame: RefObject<ViewRef | null>, reveal: () => void) {
  const empty = useRef(null)
  useDesktopInteraction(desktop ? frame : empty, { onPointerMove: reveal })
}

export function useSecondaryClick(action?: () => void) {
  const target = useRef<ViewRef>(null)
  useDesktopInteraction(target, { onSecondaryClick: action })
  return desktop && action ? target : undefined
}

type Commands =
  | { showTab: (tab: AppTab) => void }
  | { toggle: () => void; mute: () => void; seek: (direction: number) => void }

function menu(commands: () => Commands): MenuItem[] {
  const navigate = (tab: AppTab) => {
    const current = commands()
    if ('showTab' in current) current.showTab(tab)
  }
  const playback = (direction: number) => {
    const current = commands()
    if ('toggle' in current) {
      if (direction) current.seek(direction)
      else current.toggle()
    }
  }
  const tabs = 'showTab' in commands()
  const app: MenuItem[] = [{ role: 'about' }]
  if (tabs) app.push({ label: 'Settings…', shortcut: 'Cmd+,', onClick: () => navigate('settings') })
  app.push({ type: 'separator' }, { role: 'hide' }, { role: 'quit' })
  return [
    { label: 'Flux', submenu: app },
    tabs
      ? {
          label: 'View',
          submenu: [
            { label: 'Home', shortcut: 'Cmd+1', onClick: () => navigate('home') },
            { label: 'Library', shortcut: 'Cmd+2', onClick: () => navigate('libraries') },
            { label: 'Search', shortcut: 'Cmd+F', onClick: () => navigate('search') },
          ],
        }
      : {
          label: 'Playback',
          submenu: [
            { label: 'Play/Pause', shortcut: 'Space', onClick: () => playback(0) },
            { label: 'Seek Backward', shortcut: 'Left', onClick: () => playback(-1) },
            { label: 'Seek Forward', shortcut: 'Right', onClick: () => playback(1) },
            {
              label: 'Toggle Mute',
              shortcut: 'M',
              onClick: () => {
                const current = commands()
                if ('mute' in current) current.mute()
              },
            },
            { role: 'toggleFullscreen', shortcut: 'F' },
          ],
        },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }] },
  ]
}

// Screens remain mounted in the stack. Only the focused screen owns the menu.
export function useDesktopMenu(commands: Commands | null) {
  const navigation = useNavigation()
  const latest = useRef(commands)
  if (commands) latest.current = commands
  const enabled = desktop && commands !== null
  useEffect(() => {
    if (!enabled) return
    let installed = false
    const install = () => {
      DesktopMenu.setApplicationMenu(menu(() => latest.current!))
      installed = true
    }
    const reset = () => {
      if (installed) DesktopMenu.resetApplicationMenu()
      installed = false
    }
    if (navigation.isFocused()) install()
    const removeFocus = navigation.addListener('focus', install)
    const removeBlur = navigation.addListener('blur', reset)
    return () => {
      removeFocus()
      removeBlur()
      reset()
    }
  }, [enabled, navigation])
}
