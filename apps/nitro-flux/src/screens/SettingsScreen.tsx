import { Linking } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import downloadIcon from '../assets/icons/download.svg'
import eyeOffIcon from '../assets/icons/eye-off.svg'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import libraryIcon from '../assets/icons/library.svg'
import listVideoIcon from '../assets/icons/list-video.svg'
import lockIcon from '../assets/icons/lock.svg'
import refreshIcon from '../assets/icons/refresh.svg'
import speedIcon from '../assets/icons/speed.svg'
import tvIcon from '../assets/icons/tv.svg'
import { familyLevelLabels } from '../family'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { BottomSheet, SheetRow } from '../components/BottomSheet'
import { SecondaryButton } from '../components/Buttons'
import { Notice } from '../components/Notice'
import { TabHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { useApp } from '../state'
import { useSyncSnapshot } from '../sync'
import { useTabSwitcher } from '../tab-context'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const RELEASES = 'https://github.com/Swastikdan/Flux/releases'

const modeLabels = { local: 'Local only', hybrid: 'Hybrid', online: 'Fully online' }
const sourceLabels = {
  all: 'All',
  device: 'This device',
  server: 'Flux Server',
  online: 'Online',
}

export function SettingsScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { account } = useSyncSnapshot()
  const { showTab } = useTabSwitcher()
  const { preferences, setPreference, localTitles, hidden, refreshLibrary, serverStatus } = useApp()
  const [update, setUpdate] = useState<{ status: string; url?: string }>()
  const [checking, setChecking] = useState(false)
  const checkUpdate = async () => {
    setChecking(true)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const response = await fetch('https://api.github.com/repos/Swastikdan/Flux/releases/latest', {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('Could not check releases')
      const release = await response.json() as {
        tag_name: string
        html_url: string
        assets: { name: string }[]
      }
      const beta = release.assets.find((asset) => /^Flux-Beta-.+\.apk$/.test(asset.name))
      setUpdate(beta
        ? { status: `Latest Beta ${release.tag_name}`, url: release.html_url }
        : { status: 'No Beta APK in the latest release' })
    } catch {
      setUpdate({ status: 'Could not check for updates' })
    } finally {
      clearTimeout(timeout)
      setChecking(false)
    }
  }
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const [sourceSheet, setSourceSheet] = useState(false)
  const reviewCount = localTitles.filter((title) => !title.tmdbId).length
  const push = (page: SettingsPage) => navigation.push('SettingsPage', { page })
  const goHome = () => showTab('home')

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Settings" onBack={goHome} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 36, gap: 14 }}>
          <SettingsSectionLabel>Mode</SettingsSectionLabel>
          <AppearanceSelector value={preferences.theme} onChange={(value) => setPreference('theme', value)} />
          <SettingsGroup>
            <SettingsRow
              title="Watching mode"
              icon={tvIcon}
              value={modeLabels[preferences.mode]}
              navigation
              onPress={() => push('watching-mode')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>Flux Server & sources</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Flux Server"
              icon={hardDriveIcon}
              value={serverStatus === 'loading'
                ? 'Checking…'
                : preferences.connected
                  ? serverStatus === 'error' ? 'Offline' : preferences.serverUrl.replace(/^https?:\/\//, '')
                  : 'Not connected'}
              navigation
              onPress={() => navigation.navigate('ServerConnect')}
            />
            <SettingsRow
              title="Library source"
              icon={libraryIcon}
              value={sourceLabels[preferences.source]}
              navigation
              onPress={() => setSourceSheet(true)}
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
              title="Sync"
              icon={refreshIcon}
              value={account ? 'On' : 'Off'}
              navigation
              onPress={() => push('sync')}
            />
            <SettingsRow
              title="Hidden titles"
              icon={eyeOffIcon}
              value={hidden.length ? String(hidden.length) : undefined}
              navigation
              onPress={() => push('hidden')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>Library</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Storage"
              icon={hardDriveIcon}
              navigation
              onPress={() => navigation.navigate('Storage')}
            />
            <SettingsRow
              title="Watchlist"
              icon={listVideoIcon}
              navigation
              onPress={() => navigation.navigate('Watchlist')}
            />
            {preferences.mode !== 'online' ? <>
              <SettingsRow
                title="Library report"
                icon={libraryIcon}
                value={reviewCount ? `${reviewCount} to review` : undefined}
                navigation
                onPress={() => push('report')}
              />
              <SettingsRow
                title="Metadata & markers"
                icon={filmIcon}
                navigation
                onPress={() => push('metadata')}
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
                onPress={scanning ? undefined : async () => {
                  setScanning(true)
                  setMessage('')
                  try {
                    await refreshLibrary()
                  } catch {
                    setMessage('Could not scan the media folders.')
                  } finally {
                    setScanning(false)
                  }
                }}
              />
              <SettingsRow
                title="Reconnect media"
                icon={refreshIcon}
                navigation
                onPress={() => navigation.navigate('LibraryRecovery')}
              />
            </> : null}
          </SettingsGroup>

          <SettingsSectionLabel>Playback</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Playback settings"
              icon={speedIcon}
              navigation
              onPress={() => push('playback')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>About</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="App update" icon={downloadIcon} subtitle={update?.status ?? 'Flux Beta'} />
            <View layout={{ flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}>
              <View layout={{ flex: 1 }}>
                <SecondaryButton label={checking ? 'Checking…' : 'Check'} disabled={checking} onPress={() => void checkUpdate()} />
              </View>
              <View layout={{ flex: 1 }}>
                <SecondaryButton label="Get from GitHub" onPress={() => {
                  void Linking.openURL(update?.url ?? RELEASES).catch(() => setMessage('Could not open GitHub.'))
                }} />
              </View>
            </View>
            <SettingsRow
              title="Open Source Licenses"
              navigation
              onPress={() => push('licenses')}
            />
          </SettingsGroup>
          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={sourceSheet} title="Library source" onClose={() => setSourceSheet(false)}>
        {(preferences.mode === 'online'
          ? (['online'] as const)
          : (['all', 'device', 'server', ...(preferences.mode === 'local' ? [] : ['online'] as const)] as const)
        ).map((source) => (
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
