import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useRef, useState } from 'react'
import calendarIcon from '../assets/icons/calendar.svg'
import castIcon from '../assets/icons/cast.svg'
import collectionsIcon from '../assets/icons/collections.svg'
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
import settingsIcon from '../assets/icons/settings.svg'
import tvIcon from '../assets/icons/tv.svg'
import userIcon from '../assets/icons/user.svg'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { CircleButton } from '../components/Buttons'
import { FluxMark } from '../components/Brand'
import { Pressable } from '../components/Pressable'
import { TabHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import { Text } from '../components/Text'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const modeLabels = { local: 'Local only', hybrid: 'Hybrid', online: 'Online' }
const familyLabels = { off: 'Off', kids: 'Kids', teens: 'Teens' }

export function SettingsScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference, watchlist, hidden, downloads } = useApp()
  const [scanState, setScanState] = useState<'idle' | 'scanning' | 'done'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const push = (page: SettingsPage) => navigation.navigate('SettingsPage', { page })

  const scan = () => {
    if (scanState === 'scanning') return
    setScanState('scanning')
    timer.current = setTimeout(() => setScanState('done'), 1800)
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <TabHeader title="Settings" />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 34, gap: 12 }}>
          <View
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 }}
            style={{ background: colors.surface, cornerRadius: 20 }}
          >
            <Pressable
              onPress={() => push('server')}
              layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 }}
            >
              <View layout={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.hover, cornerRadius: 999 }}>
                <FluxMark size={26} />
              </View>
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="bold" fontSize={17} color={colors.ink}>Flux Server</Text>
                <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
                  {preferences.connected ? `Connected · ${preferences.serverUrl.replace('https://', '')}` : 'Not connected'}
                </Text>
                <Text weight="medium" fontSize={11} color={preferences.connected ? colors.success : colors.muted}>
                  {preferences.connected ? '● Online' : '○ Offline'}
                </Text>
              </View>
            </Pressable>
            <CircleButton icon={castIcon} onPress={() => navigation.navigate('Remote')} size={40} iconSize={18} />
          </View>

          <AppearanceSelector value={preferences.theme} onChange={(value) => setPreference('theme', value)} />

          <SettingsSectionLabel>Watching</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Watching mode"
              icon={tvIcon}
              value={modeLabels[preferences.mode]}
              onPress={() => push('watching-mode')}
            />
            <SettingsRow
              title="Library source"
              icon={libraryIcon}
              value={preferences.source === 'all' ? 'All sources' : preferences.source === 'device' ? 'This device' : preferences.source === 'server' ? 'Flux Server' : 'Online'}
              onPress={() => push('watching-mode')}
            />
            <SettingsRow
              title="Playback"
              icon={settingsIcon}
              value={`Skip ${preferences.seekSeconds}s`}
              onPress={() => push('playback')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Kids & family</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Kids & family mode"
              icon={lockIcon}
              value={familyLabels[preferences.familyLevel]}
              onPress={() => push('family')}
            />
            <SettingsRow
              title="Sync"
              icon={refreshIcon}
              value={preferences.syncEnabled ? 'On' : 'Off'}
              onPress={() => push('sync')}
            />
            <SettingsRow
              title="Hidden titles"
              icon={eyeOffIcon}
              value={hidden.length ? String(hidden.length) : undefined}
              onPress={() => push('hidden')}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Library</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="Storage" icon={hardDriveIcon} value="3.9 TB" onPress={() => navigation.navigate('Storage')} />
            <SettingsRow title="Watchlist" icon={listVideoIcon} value={String(watchlist.length)} onPress={() => navigation.navigate('Watchlist')} />
            <SettingsRow title="Collections" icon={collectionsIcon} onPress={() => navigation.navigate('Collections')} />
            <SettingsRow title="Episode calendar" icon={calendarIcon} onPress={() => navigation.navigate('Calendar')} />
            <SettingsRow title="Library report" icon={libraryIcon} value="3 to review" onPress={() => push('metadata')} />
            <SettingsRow title="Metadata & markers" icon={filmIcon} onPress={() => push('metadata')} />
            <SettingsRow title="Media folders" icon={folderIcon} onPress={() => push('folders')} />
            <SettingsRow
              title={scanState === 'scanning' ? 'Scanning…' : 'Scan library'}
              subtitle={scanState === 'done' ? 'Last scan finished just now' : undefined}
              icon={refreshIcon}
              onPress={scan}
              last
            />
          </SettingsGroup>

          <SettingsSectionLabel>Downloads</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow
              title="Downloads"
              icon={downloadIcon}
              value={String(downloads.length)}
              onPress={() => push('downloads')}
            />
            <SettingsRow title="Download accounts" icon={userIcon} value="2 accounts" onPress={() => push('downloads')} last />
          </SettingsGroup>

          <SettingsSectionLabel>App</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="App updates" icon={refreshIcon} value="Up to date" onPress={() => push('updates')} />
            <SettingsRow title="Licenses" icon={infoIcon} onPress={() => push('licenses')} />
            <SettingsRow title="About Flux" icon={infoIcon} value="1.0.0" onPress={() => push('about')} last />
          </SettingsGroup>

          <View layout={{ alignItems: 'center', gap: 4, paddingTop: 14 }}>
            <Text weight="bold" fontSize={12} color={colors.muted}>Flux for NitroUI</Text>
            <Text weight="regular" fontSize={11} color={colors.quiet}>Native React · built with NitroUI</Text>
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
