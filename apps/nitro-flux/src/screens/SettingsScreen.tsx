import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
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
import speedIcon from '../assets/icons/speed.svg'
import tvIcon from '../assets/icons/tv.svg'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { BottomSheet, SheetRow } from '../components/BottomSheet'
import { TabHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { useApp } from '../state'
import { useTabSwitcher } from '../tab-context'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const modeLabels = { local: 'Local only', hybrid: 'Hybrid', online: 'Fully online' }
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
  const { showTab } = useTabSwitcher()
  const { preferences, setPreference, localTitles, hidden } = useApp()
  const [sourceSheet, setSourceSheet] = useState(false)
  const push = (page: SettingsPage) => navigation.navigate('SettingsPage', { page })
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
              value={preferences.connected ? preferences.serverUrl.replace(/^https?:\/\//, '') : 'Not connected'}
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
              value={familyLabels[preferences.familyLevel]}
              navigation
              onPress={() => push('family')}
            />
            <SettingsRow
              title="Sync"
              icon={refreshIcon}
              value={preferences.connected ? 'Flux Server' : undefined}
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
              value={localTitles.length ? `${localTitles.filter((title) => !title.tmdbId).length} unmatched` : undefined}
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
              title="Scan library"
              icon={refreshIcon}
              onPress={() => push('scan')}
            />
            <SettingsRow
              title="Reconnect media"
              icon={refreshIcon}
              navigation
              onPress={() => navigation.navigate('LibraryRecovery')}
            />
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
            <SettingsRow title="App updates" icon={downloadIcon} navigation onPress={() => push('updates')} />
            <SettingsRow
              title="Open Source Licenses"
              icon={infoIcon}
              navigation
              onPress={() => push('licenses')}
            />
          </SettingsGroup>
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
