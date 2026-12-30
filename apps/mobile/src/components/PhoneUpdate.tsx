import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { nativeLibrary } from '@/local-library'
import { useApp } from '@/state'
import { actionLabel, apkTarget, type UiUpdate } from '@/update-status'
import { SecondaryButton, Text, useColors } from '@/ui'

const ignoredKey = 'flux.ignored-apk'
const android = Platform.OS === 'android'

function useController() {
  const [ui, setUi] = useState<UiUpdate>({})
  const [percent, setPercent] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [ignored, setIgnored] = useState(() => android ? FluxStorage.read(ignoredKey) : '')
  const busy = useRef(false)
  useEffect(() => {
    if (!android) return
    FluxStorage.setUiUpdateListener((snapshot) => setUi(JSON.parse(snapshot)))
    // Foreground transitions check immediately in Android. Cover long running sessions too.
    const timer = setInterval(() => {
      if (FluxStorage.isForeground() && !busy.current) FluxStorage.checkUiUpdate()
    }, 30 * 60_000)
    return () => {
      clearInterval(timer)
      FluxStorage.setUiUpdateListener(undefined)
    }
  }, [])

  function ignore() {
    if (ui.required || !ui.apkBuild) return
    const id = String(ui.apkBuild)
    FluxStorage.write(ignoredKey, id)
    setIgnored(id)
  }

  async function act() {
    if (busy.current || ui.checking) return
    setMessage('')
    if (!android) {
      setUi({ checking: true })
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 8000)
      try {
        for (let page = 1; ; page++) {
          const response = await fetch(`https://api.github.com/repos/Swastikdan/Flux/releases?per_page=30&page=${page}`,
            { signal: controller.signal })
          if (!response.ok) throw new Error()
          const releases = await response.json() as { tag_name: string; prerelease: boolean; assets: { name: string }[] }[]
          const found = releases.find(r => !r.prerelease && /-build\.\d+$/.test(r.tag_name) &&
            r.assets.some(a => /^Flux-Android-.+\.apk$/.test(a.name)))
          if (found || releases.length < 30) {
            setMessage(found ? `Version ${found.tag_name.slice(1).split('-build.')[0]} available` : 'No Android update found')
            break
          }
        }
      } catch {
        setMessage('Could not check for updates')
      } finally {
        clearTimeout(timeout)
        setUi({})
      }
      return
    }
    const apk = apkTarget(ui)
    if (!apk) {
      if (ui.ready) FluxStorage.restartForUpdate(false)
      else FluxStorage.checkUiUpdate()
      return
    }
    busy.current = true
    setPercent(0)
    const poll = setInterval(() => {
      const value = nativeLibrary().updateProgress()
      if (value >= 0) setPercent(value)
    }, 250)
    try {
      const result = await nativeLibrary().installUpdate(apk.url, apk.digest)
      setMessage(result === 'permission'
        ? 'Allow installs from Flux in Android settings, then tap Install again.'
        : 'Android installer opened')
    } catch (error) {
      setMessage(error instanceof Error ? error.message.split('\n')[0] || 'Install failed' : 'Install failed')
    } finally {
      clearInterval(poll)
      busy.current = false
      setPercent(null)
    }
  }
  return { ui, percent, message, ignored, ignore, act }
}

const Context = createContext<ReturnType<typeof useController> | null>(null)
export function usePhoneUpdate() {
  const controller = useContext(Context)
  if (!controller) throw new Error('Missing phone update provider')
  return controller
}

export function PhoneUpdateProvider({ children }: PropsWithChildren) {
  const controller = useController()
  return (
    <Context.Provider value={controller}>
      {controller.ui.required ? <UpdatePrompt /> : children}
    </Context.Provider>
  )
}

export function UpdateAction() {
  const { ui, percent, act } = usePhoneUpdate()
  return <SecondaryButton label={actionLabel(ui, percent)} disabled={!!ui.checking || percent !== null}
    onPress={() => void act()} />
}

function UpdatePrompt() {
  const { ui, percent, ignore, message } = usePhoneUpdate()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View layout={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}
      style={{ background: colors.canvas }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
        <ScrollViewContent layout={{ padding: 24, gap: 16 }}>
          <Text weight="bold" fontSize={22}>{`Flux ${ui.apkVersion} ${ui.required ? "required" : "available"}`}</Text>
          {ui.notes ? <Text fontSize={15}>{ui.notes}</Text> : null}
          {message ? <Text fontSize={14}>{message}</Text> : null}
          <View layout={{ flexDirection: 'row', gap: 12 }}>
            <UpdateAction />
            {!ui.required ? <SecondaryButton label="Ignore" disabled={percent !== null} onPress={ignore} /> : null}
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

// Mounted only on focused Home with no open sheets. Android also verifies idle input,
// foreground focus, playback, PiP and WebView state immediately before reloading.
export function HomeUpdate() {
  const { ui, percent, ignored } = usePhoneUpdate()
  const { preferences } = useApp()
  useEffect(() => {
    if (!ui.ready || percent !== null) return
    const apply = () => {
      if (FluxStorage.isForeground()) FluxStorage.restartForUpdate(true)
    }
    const timer = setInterval(apply, 5000)
    return () => clearInterval(timer)
  }, [ui.ready, percent])
  if (!preferences.autoUpdate || !ui.apkBuild || ignored === String(ui.apkBuild)) return null
  return (
    <View layout={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <UpdatePrompt />
    </View>
  )
}
