import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { desktop, tv } from '@/desktop'
import { getInstalledAppInfo, nativeLibrary } from '@/local-library'
import { useApp } from '@/state'
import { readText, writeText } from '@/storage'
import {
  actionLabel,
  apkTarget,
  macUpdate,
  newestMacRelease,
  type GithubRelease,
  type UiUpdate,
} from '@/update-status'
import { FluxMark, metrics, Pressable, SecondaryButton, Text, useColors } from '@/ui'

const android = Platform.OS === 'android'
const mac = desktop && !tv
const SKIPPED = 'flux.update.skipped'
const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

async function findMacUpdate(): Promise<UiUpdate> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const native = Number(readText('flux.mac.native'))
    const highest = Number(readText('flux.mac.highest'))
    // Every platform shares one release list, newest first.
    for (let page = 1; ; page++) {
      const response = await fetch(
        `https://api.github.com/repos/Swastikdan/Flux/releases?per_page=100&page=${page}`,
        { signal: controller.signal },
      )
      if (!response.ok) throw new Error()
      const releases = (await response.json()) as GithubRelease[]
      const newest = newestMacRelease(releases, native, highest)
      if (newest || releases.length < 100) return macUpdate(newest, getInstalledAppInfo().version)
    }
  } catch {
    return { notice: 'failed' }
  } finally {
    clearTimeout(timeout)
  }
}

function useController() {
  const { autoUpdate } = useApp().preferences
  const [ui, setUi] = useState<UiUpdate>({})
  const [percent, setPercent] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const requested = useRef(false)
  const [offer, setOffer] = useState<number | string>()
  const busy = useRef(false)
  useEffect(() => {
    if (!android) return
    FluxStorage.setUiUpdateListener((snapshot) => {
      const next: UiUpdate = JSON.parse(snapshot)
      setUi(next)
      if (!next.checking && requested.current) {
        requested.current = false
        if (next.notice !== 'failed') setOffer(next.apkBuild ?? (next.ready ? next.pending : undefined))
      }
    })
    // Foreground transitions check immediately in Android. Cover long running sessions too.
    const timer = setInterval(() => {
      if (FluxStorage.isForeground() && !busy.current) FluxStorage.checkUiUpdate()
    }, 30 * 60_000)
    return () => {
      clearInterval(timer)
      FluxStorage.setUiUpdateListener(undefined)
    }
  }, [])

  async function checkMac(manual = false) {
    if (busy.current) return
    busy.current = true
    setUi({ checking: true })
    const next = await findMacUpdate()
    busy.current = false
    setUi(next)
    if (autoUpdate && !manual && !next.required && next.download && (await install(next.download, true))) {
      setUi({ ...next, staged: true })
      return
    }
    if (manual || next.apkVersion !== readText(SKIPPED)) setOffer(next.apkVersion)
  }

  // Once per launch, so the offer never lands on top of a video.
  const checked = useRef(false)
  useEffect(() => {
    if (!mac || (checked.current && !autoUpdate)) return
    checked.current = true
    void checkMac()
  }, [autoUpdate])

  async function install(apk: { url: string; digest: string }, atQuit: boolean) {
    busy.current = true
    setPercent(0)
    const poll = setInterval(() => {
      const value = nativeLibrary().updateProgress()
      if (value >= 0) setPercent(value)
    }, 250)
    try {
      const result = await nativeLibrary().installUpdate(apk.url, apk.digest, atQuit)
      if (!atQuit) {
        setMessage(result === 'permission'
          ? 'Allow installs from Flux in Android settings, then tap Install again.'
          : result === 'restarting'
            ? 'Restarting Flux…'
            : 'Android installer opened')
      }
      return true
    } catch (error) {
      setMessage(error instanceof Error ? error.message.split('\n')[0] || 'Install failed' : 'Install failed')
      return false
    } finally {
      clearInterval(poll)
      busy.current = false
      setPercent(null)
    }
  }

  async function act(now: boolean) {
    if (busy.current || ui.checking) return
    setMessage('')
    if (mac && !(now && ui.download)) return checkMac(true)
    if (!now) {
      requested.current = true
      setOffer(undefined)
      FluxStorage.checkUiUpdate()
      return
    }
    const apk = apkTarget(ui)
    if (!apk) {
      if (ui.ready) FluxStorage.restartForUpdate(false)
      return
    }
    await install(apk, false)
  }
  const showModal = ui.required || (offer !== undefined &&
    (offer === (ui.apkBuild ?? ui.apkVersion) || (ui.ready && offer === ui.pending)))
  function ignore() {
    if (mac && ui.apkVersion) writeText(SKIPPED, ui.apkVersion)
    setOffer(undefined)
  }
  return { ui, percent, message, offer, showModal, ignore, act }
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
      <View layout={{ flex: 1 }}>
        {children}
        {controller.showModal ? <UpdateModal /> : null}
      </View>
    </Context.Provider>
  )
}

export function UpdateAction({ install = false }: { install?: boolean } = {}) {
  const { ui, percent, act } = usePhoneUpdate()
  return (
    <View layout={{ minWidth: mac ? undefined : 112 }}>
      <SecondaryButton
        full={!mac}
        size="compact"
        label={actionLabel(ui, percent, install)}
        disabled={!!ui.checking || percent !== null}
        onPress={() => void act(install)}
      />
    </View>
  )
}

function UpdateModal() {
  const { ui, percent, ignore, message } = usePhoneUpdate()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const notes = ui.notes?.trim() || (ui.required
    ? 'Install this update to continue using Flux.'
    : 'An update is available. Release notes were not provided.')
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
      <View layout={fill} style={{ background: colors.scrim }}>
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
          boxShadow: colors.shadows.menuShadow,
        }}
      >
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <FluxMark size={22} />
          <Text weight="bold" fontSize={18} color={colors.ink}>
            {`Flux ${ui.apkVersion ?? ui.version} ${ui.required ? 'required' : 'available'}`}
          </Text>
        </View>
        <Text weight="medium" fontSize={15} color={colors.ink}>What’s new</Text>
        {/* Nitro ScrollView defaults to flex: 1 and collapses inside a content-sized dialog. */}
        <View layout={{ width: '100%', height: 130, minHeight: 46, flexShrink: 1 }}>
          <ScrollView layout={{ flex: 1, width: '100%' }} contentInsetAdjustmentBehavior="never">
            <ScrollViewContent layout={{ width: '100%', paddingVertical: 2, paddingRight: 6 }}>
              <Text fontSize={14} lineHeight={21} color={colors.muted}>
                {notes}
              </Text>
            </ScrollViewContent>
          </ScrollView>
        </View>
        {ui.download ? (
          <Text fontSize={13} color={colors.muted}>Flux will restart to finish installing.</Text>
        ) : null}
        {message ? <Text fontSize={13} color={colors.muted}>{message}</Text> : null}
        <View layout={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
          {!ui.required ? (
            <SecondaryButton size="compact" label="Later" disabled={percent !== null} onPress={ignore} />
          ) : null}
          <UpdateAction install />
        </View>
      </View>
    </View>
  )
}
