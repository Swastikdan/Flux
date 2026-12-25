import { nativeLibrary } from '@/local-library'
import { Linking, Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import downloadIcon from '@/assets/icons/download.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import libraryIcon from '@/assets/icons/library.svg'
import listVideoIcon from '@/assets/icons/list-video.svg'
import lockIcon from '@/assets/icons/lock.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import serverIcon from '@/assets/icons/server-stack.svg'
import speedIcon from '@/assets/icons/speed.svg'
import { familyLevelLabels } from '@/family'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { SecondaryButton } from '@/components/Buttons'
import { Notice } from '@/components/Notice'
import { TabHeader } from '@/components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { triggerHaptic } from '@/haptics'
import type { RootStackParamList, SettingsPage } from '@/navigation'
import { useApp } from '@/state'
import { tabBarHeight, useTabSwitcher } from '@/tab-context'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

const RELEASES = 'https://github.com/Swastikdan/Flux/releases'
const RELEASE_API = 'https://api.github.com/repos/Swastikdan/Flux/releases'

type AndroidRelease = {
  tag_name: string
  html_url: string
  prerelease: boolean
  assets: { name: string; browser_download_url: string; digest?: string }[]
}

async function findAndroidUpdate(signal: AbortSignal) {
  for (let page = 1; ; page++) {
    const response = await fetch(`${RELEASE_API}?per_page=30&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    })
    if (!response.ok) throw new Error('Could not check releases')
    const releases = (await response.json()) as AndroidRelease[]
    for (const release of releases) {
      if (release.prerelease) continue
      const build = Number(/-build\.(\d+)$/.exec(release.tag_name)?.[1])
      if (!Number.isSafeInteger(build) || build < 1) continue
      const asset = release.assets.find((entry) => /^Flux-Android-.+\.apk$/.test(entry.name))
      if (asset) return { release, build, asset }
    }
    if (releases.length < 30) return undefined
  }
}

const sourceLabels = {
  all: 'All',
  device: 'This device',
  server: 'Flux Server',
}

export function SettingsScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { showTab } = useTabSwitcher()
  const { preferences, setPreference, localTitles, hidden, refreshLibrary, serverStatus, pebbly } =
    useApp()
  const [update, setUpdate] = useState<{
    status: string
    url?: string
    apk?: { url: string; digest: string }
  }>()
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null)
  const downloadLabel = installing
    ? downloadPercent == null
      ? 'Downloading…'
      : `Downloading ${downloadPercent}%`
    : undefined
  const checkUpdate = async () => {
    if (checking || installing) return
    setMessage('')
    setChecking(true)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const available = await findAndroidUpdate(controller.signal)
      if (!available) {
        setUpdate({ status: 'No Android update found' })
        return
      }
      const { release, build, asset } = available
      const digest = /^sha256:([a-f0-9]{64})$/.exec(asset.digest ?? '')?.[1]
      const current = Platform.OS === 'android' ? nativeLibrary().installedBuild() : 0
      setUpdate({
        status:
          build <= current ? 'Flux is up to date' : `Latest Android release ${release.tag_name}`,
        url: release.html_url,
        apk:
          Platform.OS === 'android' && build > current && digest
            ? { url: asset.browser_download_url, digest }
            : undefined,
      })
    } catch {
      setUpdate({ status: 'Could not check for updates' })
    } finally {
      clearTimeout(timeout)
      setChecking(false)
    }
  }
  const install = async () => {
    if (!update?.apk || installing || checking) return
    setInstalling(true)
    setDownloadPercent(null)
    setMessage('')
    const poll =
      Platform.OS === 'android'
        ? setInterval(() => {
            try {
              const percent = Math.round(nativeLibrary().updateProgress())
              if (percent >= 0) setDownloadPercent(percent)
            } catch {}
          }, 250)
        : null
    try {
      const result = await nativeLibrary().installUpdate(update.apk.url, update.apk.digest)
      if (result === 'permission') {
        setMessage('To continue, allow installs from Flux in Android settings, then tap Install update again.')
      } else {
        // Opening the installer gives us no verdict. Recheck the release before offering another install.
        setUpdate({ status: 'Android installer opened', url: update.url })
        setMessage('If Play Protect blocks this update, keep your current version and wait for a reviewed release.')
      }
    } catch (error) {
      const detail =
        error instanceof Error
          ? (error.message
              .replace(/^(?:java|javax|android)(?:\.[\w$]+)+:\s*/, '')
              .split('\n')[0]
              ?.trim() ?? '')
          : ''
      setMessage(detail || 'The update could not be installed.')
    } finally {
      if (poll) clearInterval(poll)
      setDownloadPercent(null)
      setInstalling(false)
    }
  }
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const [sourceSheet, setSourceSheet] = useState(false)
  const reviewCount = localTitles.filter(
    (title) => !title.tmdbId && !hidden.includes(title.id),
  ).length
  const showLibrarySource = preferences.connected
  const push = (page: SettingsPage) => navigation.push('SettingsPage', { page })
  const goHome = () => showTab('home')

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Settings" onBack={goHome} />
      <ScrollView
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
      >
        <ScrollViewContent
          layout={{
            paddingHorizontal: 20,
            paddingTop: 4,
            paddingBottom: insets.bottom + tabBarHeight + 42,
            gap: 14,
          }}
        >
          <SettingsSectionLabel>Tracking</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Watchlist"
              icon={listVideoIcon}
              navigation
              onPress={() => navigation.navigate('Watchlist')}
            />
            <SettingsRow
              title="Pebbly sync"
              icon={refreshIcon}
              value={pebbly.token ? 'On' : 'Off'}
              navigation
              onPress={() => push('pebbly')}
            />
            <SettingsRow
              title="Metadata"
              icon={filmIcon}
              navigation
              onPress={() => push('metadata')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Kids & family</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Kids & family mode"
              icon={lockIcon}
              value={familyLevelLabels[preferences.familyLevel]}
              navigation
              onPress={() => push('family')}
            />
            <SettingsRow
              title="Hidden titles"
              icon={eyeOffIcon}
              value={hidden.length ? String(hidden.length) : undefined}
              navigation
              onPress={() => push('hidden')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Flux Server & sources</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Flux Server"
              icon={serverIcon}
              value={
                !preferences.connected || serverStatus === 'disconnected'
                  ? 'Not connected'
                  : serverStatus === 'loading'
                    ? 'Checking…'
                    : serverStatus === 'error'
                      ? 'Not reachable'
                      : preferences.serverUrl.replace(/^https?:\/\//, '')
              }
              navigation
              onPress={() => navigation.navigate('ServerConnect')}
              last={!showLibrarySource}
            />
            {showLibrarySource ? (
              <SettingsRow
                title="Library source"
                icon={libraryIcon}
                value={sourceLabels[preferences.source]}
                navigation
                onPress={() => setSourceSheet(true)}
                last
              />
            ) : null}
          </SettingsGroup>

          <SettingsSectionLabel>Media on this device</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Storage"
              icon={hardDriveIcon}
              navigation
              onPress={() => navigation.navigate('Storage')}
            />
            {Platform.OS === 'android' ? (
              <SettingsRow
                title="Downloads"
                icon={downloadIcon}
                navigation
                onPress={() => navigation.navigate('Downloads')}
              />
            ) : null}
            <SettingsRow
              title="Library report"
              icon={libraryIcon}
              value={reviewCount ? `${reviewCount} to review` : undefined}
              navigation
              onPress={() => push('report')}
            />
            <SettingsRow
              title="Media folders"
              icon={folderIcon}
              navigation
              onPress={() => push('folders')}
            />
            <SettingsRow
              title={scanning ? 'Scanning…' : 'Scan library'}
              icon={refreshIcon}
              onPress={
                scanning
                  ? undefined
                  : async () => {
                      setScanning(true)
                      setMessage('')
                      try {
                        await refreshLibrary()
                        triggerHaptic('success')
                      } catch {
                        triggerHaptic('error')
                        setMessage('Could not scan the media folders.')
                      } finally {
                        setScanning(false)
                      }
                    }
              }
            />
            <SettingsRow
              title="Reconnect media"
              icon={refreshIcon}
              navigation
              onPress={() => navigation.navigate('LibraryRecovery')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Playback</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Playback settings"
              icon={speedIcon}
              navigation
              onPress={() => push('playback')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>About</SettingsSectionLabel>
          <SettingsGroup>
            <View
              layout={{ overflow: 'hidden' }}
              style={{ background: colors.surface, cornerRadius: 6 }}
            >
              <SettingsRow
                title="App update"
                icon={downloadIcon}
                subtitle={downloadLabel ?? update?.status ?? 'Flux'}
                divider={false}
              />
              <View
                layout={{ flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}
              >
                <View layout={{ flex: 1 }}>
                  <SecondaryButton
                    label={checking ? 'Checking…' : 'Check'}
                    disabled={checking || installing}
                    onPress={() => void checkUpdate()}
                  />
                </View>
                {update?.apk ? (
                  <View layout={{ flex: 1 }}>
                    <SecondaryButton
                      label="Install update"
                      disabled={installing || checking}
                      onPress={() => void install()}
                    />
                  </View>
                ) : (
                  <View layout={{ flex: 1 }}>
                    <SecondaryButton
                      label={update?.url ? 'Release notes' : 'GitHub releases'}
                      disabled={checking || installing}
                      onPress={() => {
                        void Linking.openURL(update?.url ?? RELEASES).catch(() =>
                          setMessage('Could not open GitHub.'),
                        )
                      }}
                    />
                  </View>
                )}
              </View>
            </View>
            <SettingsRow
              title="Open Source Licenses"
              navigation
              onPress={() => push('licenses')}
              last
            />
          </SettingsGroup>
          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet
        open={showLibrarySource && sourceSheet}
        title="Library source"
        onClose={() => setSourceSheet(false)}
      >
        {(['all', 'device', 'server'] as const).map((source) => (
          <SheetRow
            key={source}
            label={sourceLabels[source]}
            role="radio"
            active={preferences.source === source}
            onPress={() => {
              setPreference('source', source)
              setSourceSheet(false)
            }}
          />
        ))}
      </BottomSheet>
    </View>
  )
}
