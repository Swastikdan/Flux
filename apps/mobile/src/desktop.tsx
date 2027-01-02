import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import {
  DesktopMenu,
  isMacOS,
  useDesktopInteraction as usePointerInteraction,
  type DesktopInteractionOptions,
  type DesktopKeyEvent,
  type MenuItem,
} from 'nitro-ui-desktop'
import { useNavigation } from 'nitro-ui-navigation'
import type { ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, type RefObject } from 'react'
import { desktopGutter, metrics } from '@/layout-metrics'
import { pressAnchor } from '@/press-anchor'
import type { AppTab } from '@/tab-context'

const mac = isMacOS()

/** The Android TV build: the desktop layout, driven by a remote instead of a pointer. */
export const tv = Platform.OS === 'android' && FluxStorage.isTelevision()

export const desktop = mac || tv

/** Height of text fields; touch needs more than a pointer. */
export const fieldHeight = desktop ? 36 : 52

/** Side margin of full-width pages. */
export const pageGutter = desktop ? desktopGutter : metrics.gutter

/** macOS virtual key code; the event's `key` is an unprintable control character. */
export const ESCAPE = 53
const LEFT_ARROW = 123
const RIGHT_ARROW = 124

export type RemoteKey =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'back'
  | 'toggle'
  | 'play'
  | 'pause'
  | 'rewind'
  | 'forward'

type RemoteHandler = (key: RemoteKey) => boolean

const remoteHandlers: RemoteHandler[] = []

// The newest screen or menu is on top, so it gets each key first.
function dispatchRemoteKey(key: string) {
  for (let index = remoteHandlers.length - 1; index >= 0; index -= 1)
    if (remoteHandlers[index]!(key as RemoteKey)) return true
  return false
}

/** Handles TV remote keys before the focused control. Return `true` to keep a key from it. */
export function useRemoteKeys(handler: RemoteHandler | null) {
  const latest = useRef(handler)
  latest.current = handler
  const enabled = tv && handler !== null
  useEffect(() => {
    if (!enabled) return
    const run: RemoteHandler = (key) => latest.current?.(key) ?? false
    remoteHandlers.push(run)
    FluxStorage.setRemoteListener(dispatchRemoteKey)
    return () => {
      remoteHandlers.splice(remoteHandlers.indexOf(run), 1)
      if (!remoteHandlers.length) FluxStorage.setRemoteListener(undefined)
    }
  }, [enabled])
}

// Android focuses pressable views by itself. Only Back needs handling, as Escape does on a Mac.
const useRemoteInteraction: typeof usePointerInteraction = (
  _target,
  { onKeyDown }: DesktopInteractionOptions,
) => {
  useRemoteKeys(
    onKeyDown
      ? (key) => key === 'back' && onKeyDown({ code: ESCAPE } as DesktopKeyEvent)
      : null,
  )
  return useRef(null)
}

export const useDesktopInteraction = tv ? useRemoteInteraction : usePointerInteraction

export function usePlayerPointer(frame: RefObject<ViewRef | null>, reveal: () => void) {
  const empty = useRef(null)
  useDesktopInteraction(desktop ? frame : empty, { onPointerMove: reveal })
}

/** Steps through a full-window gallery with the arrow keys or a two-finger swipe on a Mac. Escape closes it. */
export function useGalleryKeys(
  target: RefObject<ViewRef | null>,
  onStep: (direction: -1 | 1) => void,
  onClose: () => void,
) {
  const empty = useRef(null)
  const latest = useRef(onStep)
  latest.current = onStep
  const keyboard = usePointerInteraction(mac ? target : empty, {
    focusable: true,
    showsFocusRing: false,
    onKeyDown: ({ code }) => {
      if (code === LEFT_ARROW) onStep(-1)
      else if (code === RIGHT_ARROW) onStep(1)
      else if (code === ESCAPE) onClose()
      else return false
      return true
    },
  })
  useEffect(() => {
    if (!mac) return
    keyboard.current?.focus()
    FluxStorage.setRemoteListener((key) => {
      latest.current(key === 'left' ? -1 : 1)
      return true
    })
    return () => FluxStorage.setRemoteListener(undefined)
  }, [keyboard])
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
  const enabled = mac && commands !== null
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
