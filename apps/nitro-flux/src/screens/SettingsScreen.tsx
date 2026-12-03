import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useRef, useState } from 'react'
import downloadIcon from '../assets/icons/download.svg'
import eyeOffIcon from '../assets/icons/eye-off.svg'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import infoIcon from '../assets/icons/info.svg'
import libraryIcon from '../assets/icons/library.svg'
import listVideoIcon from '../assets/icons/list-video.svg'
import lockIcon from '../assets/icons/lock.svg'
import refreshIcon from '../assets/icons/refresh.svg'
import slidersIcon from '../assets/icons/sliders.svg'
import tvIcon from '../assets/icons/tv.svg'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { TabHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const modeLabels = { local: 'Local only', hybrid: 'Hybrid', online: 'Online' }
const familyLabels = { off: 'Off', kids: 'Kids', teens: 'Teens' }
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
  const { preferences, setPreference, watchlist, hidden } = useApp()
  const [scanState, setScanState] = useState<'idle' | 'scanning' | 'done'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const push = (page: SettingsPage) => navigation.navigate('SettingsPage', { page })
  const goHome = () => (navigation as unknown as { navigate: (name: string) => void }).navigate('Home')

  const scan = () => {
    if (scanState === 'scanning') return
    setScanState('scanning')
    timer.current = setTimeout(() => setScanState('done'), 1800)
  }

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
              value={preferences.connected ? preferences.serverUrl.replace(/^https?:\/\//, '') : 'Not connected'}
              navigation
              onPress={() => push('server')}
            />
            <SettingsRow
              title="Library source"
              icon={libraryIcon}
              value={sourceLabels[preferences.source]}
              navigation
              onPress={() => push('watching-mode')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>Kids & family</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Kids & family mode"
              icon={lockIcon}
              value={familyLabels[preferences.familyLevel]}
              navigation
              onPress={() => push('family')}
            />
            <SettingsRow
              title="Sync"
              icon={refreshIcon}
              value={preferences.syncEnabled ? 'On' : 'Off'}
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
            <SettingsRow
              title="Library report"
              icon={libraryIcon}
              value="3 to review"
              navigation
              onPress={() => push('metadata')}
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
              title={scanState === 'scanning' ? 'Scanning…' : 'Scan library'}
              subtitle={scanState === 'done' ? 'Last scan finished just now' : undefined}
              icon={refreshIcon}
              onPress={scan}
            />
            <SettingsRow
              title="Reconnect media"
              icon={refreshIcon}
              navigation
              onPress={() => push('folders')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>Playback</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Playback settings"
              icon={slidersIcon}
              navigation
              onPress={() => push('playback')}
            />
          </SettingsGroup>

          <SettingsSectionLabel>About</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="App update"
              subtitle="Version 1.0.0-beta"
              value="Up to date"
              icon={downloadIcon}
              navigation
              onPress={() => push('updates')}
            />
            <SettingsRow
              title="Open Source Licenses"
              icon={infoIcon}
              navigation
              onPress={() => push('licenses')}
            />
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
