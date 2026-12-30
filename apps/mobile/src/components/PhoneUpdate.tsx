import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { nativeLibrary } from '@/local-library'
import { useApp } from '@/state'
import { actionLabel, apkTarget, type UiUpdate } from '@/update-status'
import { FluxMark, metrics, Pressable, SecondaryButton, shadows, Text, useColors } from '@/ui'

const ignoredKey = 'flux.ignored-apk'
const android = Platform.OS === 'android'
const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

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
  const { preferences } = useApp()
  const showModal =
    controller.ui.required ||
    (preferences.autoUpdate &&
      Boolean(controller.ui.apkBuild) &&
      controller.ignored !== String(controller.ui.apkBuild))
  return (
    <Context.Provider value={controller}>
      <View layout={{ flex: 1 }}>
        {children}
        {showModal ? <UpdateModal /> : null}
      </View>
    </Context.Provider>
  )
}

export function UpdateAction() {
  const { ui, percent, act } = usePhoneUpdate()
  return (
    <View layout={{ minWidth: 112 }}>
      <SecondaryButton
        full
        label={actionLabel(ui, percent)}
        disabled={!!ui.checking || percent !== null}
        onPress={() => void act()}
      />
    </View>
  )
}

function UpdateModal({ onDismiss }: { onDismiss?: () => void }) {
  const { ui, percent, ignore, message } = usePhoneUpdate()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const notes = ui.notes?.trim() || (ui.required
    ? 'Install this Android update to continue using Flux.'
    : 'An Android app update is available. Release notes were not provided.')
  return (
    <View
      layout={{
        ...fill,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: metrics.gutter,
        paddingTop: insets.top + 16,
        paddingBottom: Math.max(insets.bottom, 16) + 16,
      }}
    >
      <View layout={fill} style={{ background: 'rgba(0,0,0,0.66)' }}>
        <Pressable onPress={() => {}} layout={fill} pressScale={1} pressOpacity={1} />
      </View>
      <View
        layout={{
          width: '100%',
          maxWidth: 420,
          maxHeight: '80%',
          padding: 20,
          gap: 14,
          borderWidth: metrics.hairline,
          overflow: 'hidden',
        }}
        style={{
          background: colors.surface,
          borderColor: colors.line,
          cornerRadius: 24,
          boxShadow: shadows.menuShadow,
        }}
      >
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <FluxMark size={22} />
          <Text weight="bold" fontSize={18} color={colors.ink}>
            {onDismiss ? `Flux ${ui.version} updated` : `Flux ${ui.apkVersion} ${ui.required ? 'required' : 'available'}`}
          </Text>
        </View>
        <Text weight="medium" fontSize={15} color={colors.ink}>What’s new</Text>
        <ScrollView
          layout={{ height: 120, flexShrink: 1 }}
          contentInsetAdjustmentBehavior="never"
        >
          <ScrollViewContent layout={{ paddingVertical: 2 }}>
            <Text fontSize={14} lineHeight={21} color={colors.muted}>
              {notes}
            </Text>
          </ScrollViewContent>
        </ScrollView>
        {!onDismiss && message ? <Text fontSize={13} color={colors.muted}>{message}</Text> : null}
        <View layout={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
          {!onDismiss && !ui.required ? (
            <SecondaryButton label="Ignore" disabled={percent !== null} onPress={ignore} />
          ) : null}
          {onDismiss ? <SecondaryButton label="Done" onPress={onDismiss} /> : <UpdateAction />}
        </View>
      </View>
    </View>
  )
}

// TabsScreen mounts this only on focused Home with no open sheets.
const seenNotesKey = 'flux.seen-update-notes'
export function HomeUpdate() {
  const { ui } = usePhoneUpdate()
  const [seen, setSeen] = useState(() => android ? FluxStorage.read(seenNotesKey) : '')
  if (!android || !ui.build || !ui.version || !ui.notes?.trim() ||
      ui.apkBuild || ui.pending || ui.ready || ui.restored || seen === String(ui.build)) return null
  return (
    <UpdateModal onDismiss={() => {
      const build = String(ui.build)
      FluxStorage.write(seenNotesKey, build)
      setSeen(build)
    }} />
  )
}
