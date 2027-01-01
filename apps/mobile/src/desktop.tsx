import {
  DesktopMenu,
  isMacOS,
  useDesktopInteraction,
  type MenuItem,
} from 'nitro-ui-desktop'
import { useNavigation } from 'nitro-ui-navigation'
import type { ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, type RefObject } from 'react'
import { desktopGutter, metrics } from '@/layout-metrics'
import { pressAnchor } from '@/press-anchor'
import type { AppTab } from '@/tab-context'

export const desktop = isMacOS()

/** Height of text fields; touch needs more than a pointer. */
export const fieldHeight = desktop ? 36 : 52

/** Side margin of full-width pages. */
export const pageGutter = desktop ? desktopGutter : metrics.gutter

/** macOS virtual key code; the event's `key` is an unprintable control character. */
export const ESCAPE = 53

export function usePlayerPointer(frame: RefObject<ViewRef | null>, reveal: () => void) {
  const empty = useRef(null)
  useDesktopInteraction(desktop ? frame : empty, { onPointerMove: reveal })
}

export function useSecondaryClick(action?: () => void) {
  const target = useRef<ViewRef>(null)
  useDesktopInteraction(target, {
    onSecondaryClick: action
      ? ({ windowX, windowY }) => {
          pressAnchor.current = { x: windowX, y: windowY, width: 0, height: 0 }
          action()
        }
      : undefined,
  })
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
