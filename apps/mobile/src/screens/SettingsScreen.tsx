import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import downloadIcon from '@/assets/icons/download.svg'
import folderIcon from '@/assets/icons/folder.svg'
import infoIcon from '@/assets/icons/info.svg'
import libraryIcon from '@/assets/icons/library.svg'
import lockIcon from '@/assets/icons/lock.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import serverIcon from '@/assets/icons/server-stack.svg'
import speedIcon from '@/assets/icons/speed.svg'
import { familyLevelLabels } from '@/family'
import type { RootStackParamList, SettingsPage } from '@/navigation'
import { useApp } from '@/state'
import { tabBarHeight, useTabSwitcher } from '@/tab-context'
import {
  BottomSheet,
  SettingsGroup,
  SettingsRow,
  SettingsSectionLabel,
  SheetRow,
  TabHeader,
  useColors,
} from '@/ui'

type Stack = StackNavigationProp<RootStackParamList>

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
  const { preferences, setPreference, localTitles, hidden, serverStatus, pebbly } = useApp()
  const [sourceSheet, setSourceSheet] = useState(false)
  const reviewCount = localTitles.filter(
    (title) => !title.tmdbId && !hidden.includes(title.id),
  ).length
  const showLibrarySource = preferences.connected
  const push = (page: SettingsPage) => navigation.push('SettingsPage', { page })
  const serverValue =
    !preferences.connected || serverStatus === 'disconnected'
      ? 'Not connected'
      : serverStatus === 'loading'
        ? 'Checking…'
        : serverStatus === 'error'
          ? 'Not reachable'
          : preferences.serverUrl.replace(/^https?:\/\//, '')

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Settings" onBack={() => showTab('home')} />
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
          <SettingsGroup>
            <SettingsRow
              title="Playback"
              icon={speedIcon}
              navigation
              onPress={() => push('playback')}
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
              title="Flux Server"
              icon={serverIcon}
              value={serverValue}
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

          <SettingsSectionLabel>Library & family</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Library & device"
              icon={folderIcon}
              value={reviewCount ? `${reviewCount} to review` : undefined}
              navigation
              onPress={() => push('device')}
            />
            <SettingsRow
              title="Pebbly sync"
              icon={refreshIcon}
              value={pebbly.token ? 'On' : 'Off'}
              navigation
              onPress={() => push('pebbly')}
            />
            <SettingsRow
              title="Kids & family"
              icon={lockIcon}
              value={familyLevelLabels[preferences.familyLevel]}
              navigation
              onPress={() => push('family')}
              last
            />
          </SettingsGroup>

          <SettingsGroup>
            <SettingsRow
              title="About & updates"
              icon={infoIcon}
              navigation
              onPress={() => push('about')}
              last
            />
          </SettingsGroup>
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
