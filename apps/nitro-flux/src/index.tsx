import { Platform } from 'nitro-ui-core'
import { Appearance, registerApp } from 'nitro-ui-renderer'
import { App } from './App'
import { readJson } from './storage'

if (Platform.OS === 'ios') {
  const { theme } = readJson<{ theme?: string }>('flux.preferences.v1', {})
  if (theme === 'dark' || theme === 'light') Appearance.setColorScheme(theme)
}

registerApp(App)
