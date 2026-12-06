import { Appearance, registerApp } from 'nitro-ui-renderer'
import { App } from '@/App'

// Flux Beta ships a single dark appearance; ignore any saved system/light choice.
Appearance.setColorScheme('dark')

registerApp(App)
