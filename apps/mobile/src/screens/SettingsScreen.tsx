import { desktop } from '@/desktop'
import { Platform } from 'nitro-ui-core'
import { metrics } from '@/layout-metrics'
import { SettingsDetail } from '@/screens/SettingsPageScreen'
import { useViewSize } from '@/responsive'
import {
  ScrollView,
  ScrollViewContent,
  View,
  useSafeAreaInsets,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { useContext, useMemo, useRef, useState } from 'react'
import downloadIcon from '@/assets/icons/download.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import libraryIcon from '@/assets/icons/library.svg'
import lockIcon from '@/assets/icons/lock.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import searchIcon from '@/assets/icons/search.svg'
import serverIcon from '@/assets/icons/server-stack.svg'
import paletteIcon from '@/assets/icons/palette.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import speedIcon from '@/assets/icons/speed.svg'
import { SettingsSidebar, SettingsSplit } from '@/components/Settings'
import { ModePicker } from '@/components/ModePicker'
import { HapticsSettings } from '@/components/HapticsSettings'
import { AppUpdateSection } from '@/components/AppUpdateSection'
import { familyLevelLabels } from '@/family'
import { triggerHaptic } from '@/haptics'
import { labNames, updateLabs, useLabs } from '@/labs'
import type { SettingsPage } from '@/navigation'
import { SettingsNavContext, useOpenSettings } from '@/settings-nav'
import { useApp } from '@/state'
import { sourceLabels } from '@/library-source'
import { tabBarHeight, useDockScroll, useTabSwitcher } from '@/tab-context'
import {
  BottomSheet,
  EmptyState,
  Notice,
  SearchField,
  SettingsGroup,
  SettingsRow,
  SettingsSectionLabel,
  SheetRow,
  TabHeader,
  Toggle,
  useColors,
} from '@/ui'

const labsAvailable = desktop || Platform.OS === 'android'

type SearchEntry = {
  id: string
  title: string
  section: string
  value?: string
  keywords: string
  icon: typeof searchIcon
  onPress: () => void
}

export function SettingsScreen() {
  const { layout } = useViewSize()
  const nav = useContext(SettingsNavContext)
  const [splitPage, setSplitPage] = useState<SettingsPage>('general')
  const sidebar = desktop ? 272 : layout === 'expanded' ? 320 : layout === 'medium' ? 264 : 0
  const page = nav?.page ?? splitPage
  const select = nav?.select ?? setSplitPage
  return (
    <View layout={{ flex: 1, flexDirection: 'row', width: '100%' }}>
      <View layout={sidebar ? { width: sidebar } : { flex: 1 }}>
        <SettingsSidebar.Provider value={sidebar > 0}>
          <SettingsList
            select={sidebar ? select : undefined}
            selectedPage={sidebar ? page : undefined}
          />
        </SettingsSidebar.Provider>
      </View>
      {sidebar ? (
        <SettingsSplit.Provider value={sidebar}>
          <SettingsDetail page={page} />
        </SettingsSplit.Provider>
      ) : null}
    </View>
  )
}

function SettingsList({
  select,
  selectedPage,
}: {
  select?: (page: SettingsPage) => void
  selectedPage?: SettingsPage
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { showTab } = useTabSwitcher()
  const { preferences, setPreference, localTitles, hidden, refreshLibrary, serverStatus, pebbly } =
    useApp()
  const { enabled: labFlags, people } = useLabs()
  const [query, setQuery] = useState('')
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const [sourceSheet, setSourceSheet] = useState(false)
  const [hapticsSheet, setHapticsSheet] = useState(false)
  const inputRef = useRef<TextInputRef>(null)

  const reviewCount = localTitles.filter(
    (title) => !title.tmdbId && !hidden.includes(title.id),
  ).length
  const showLibrarySource = preferences.connected
  const openSettings = useOpenSettings()
  const push = select ?? openSettings
  // Beside a page, the list only navigates. Its switches and pickers live on the pages.
  const split = select !== undefined
  const serverValue =
    !preferences.connected || serverStatus === 'disconnected'
      ? 'Not connected'
      : serverStatus === 'loading'
        ? 'Checking…'
        : serverStatus === 'error'
          ? 'Not reachable'
          : preferences.serverUrl.replace(/^https?:\/\//, '')

  const scanLibrary = async () => {
    if (scanning) return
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

  const searchEntries = useMemo<SearchEntry[]>(
    () => [
      {
        id: 'homeLayout',
        title: 'Customize Home',
        section: 'App preferences',
        keywords: 'home layout reorder hide sections customize',
        icon: slidersIcon,
        onPress: () => push(split ? 'general' : 'homeLayout'),
      },
      {
        id: 'spoilers',
        title: labNames.spoilers,
        section: 'App preferences',
        value: labFlags.spoilers ? 'On' : 'Off',
        keywords: 'spoiler protection hide episode details watched',
        icon: eyeOffIcon,
        onPress: () =>
          split
            ? push('general')
            : updateLabs({ enabled: { ...labFlags, spoilers: !labFlags.spoilers } }),
      },
      {
        id: 'handoff',
        title: labNames.handoff,
        section: 'Playback & sources',
        value: labFlags.handoff ? 'On' : 'Off',
        keywords: 'handoff sync resume continue watching multi device local server pebbly',
        icon: refreshIcon,
        onPress: () =>
          split
            ? push('playback')
            : updateLabs({ enabled: { ...labFlags, handoff: !labFlags.handoff } }),
      },
      ...(labsAvailable
        ? [
            {
              id: 'labs',
              title: 'Labs',
              section: 'Playback & sources',
              keywords: desktop
                ? 'experimental find movies shows local videos library backup restore'
                : 'experimental smart downloads wifi next episode light mode theme appearance',
              icon: slidersIcon,
              onPress: () => push('labs'),
            },
          ]
        : []),
      {
        id: 'about',
        title: 'About & App update',
        section: 'About',
        keywords: 'update version check install auto release github',
        icon: downloadIcon,
        onPress: () => push('about'),
      },
      {
        id: 'licenses',
        title: 'Open Source Licenses',
        section: 'About',
        keywords: 'licenses legal credits',
        icon: libraryIcon,
        onPress: () => push('licenses'),
      },
      {
        id: 'haptics',
        title: 'Haptic feedback',
        section: 'App preferences',
        value: preferences.hapticsEnabled ? 'On' : 'Off',
        keywords: 'haptics vibration touch taps strength intensity frequency',
        icon: slidersIcon,
        onPress: () => (split ? push('general') : setHapticsSheet(true)),
      },
      {
        id: 'folders',
        title: 'Media folders',
        section: 'Media on this device',
        keywords: 'folders directories paths local files',
        icon: folderIcon,
        onPress: () => push('folders'),
      },
      {
        id: 'scan',
        title: scanning ? 'Scanning…' : 'Scan library',
        section: 'Media on this device',
        keywords: 'rescan refresh index local files',
        icon: refreshIcon,
        onPress: () => (split ? push('scan') : void scanLibrary()),
      },
      {
        id: 'report',
        title: 'Library report',
        section: 'Media on this device',
        value: reviewCount ? `${reviewCount} to review` : undefined,
        keywords: 'unmatched review identify tmdb report',
        icon: libraryIcon,
        onPress: () => push('report'),
      },
      {
        id: 'storage',
        title: 'Storage',
        section: 'Media on this device',
        keywords: 'space disk cache delete cleanup',
        icon: hardDriveIcon,
        onPress: () => push('storage'),
      },
      {
        id: 'reconnect',
        title: 'Reconnect media',
        section: 'Media on this device',
        keywords: 'permissions recover missing folders',
        icon: refreshIcon,
        onPress: () => push('recovery'),
      },
      {
        id: 'metadata',
        title: 'Metadata',
        section: 'Tracking & family',
        keywords: 'tmdb language region posters artwork',
        icon: filmIcon,
        onPress: () => push('metadata'),
      },
      {
        id: 'hidden',
        title: 'Hidden titles',
        section: 'Tracking & family',
        value: hidden.length ? String(hidden.length) : undefined,
        keywords: 'hide unhide blocked titles',
        icon: eyeOffIcon,
        onPress: () => push('hidden'),
      },
      {
        id: 'pebbly',
        title: 'Pebbly sync',
        section: 'Tracking & family',
        value: pebbly.token ? 'On' : 'Off',
        keywords: 'sync account cloud backup watchlist',
        icon: refreshIcon,
        onPress: () => push('pebbly'),
      },
      {
        id: 'family',
        title: 'Kids & family mode',
        section: 'Tracking & family',
        value: familyLevelLabels[preferences.familyLevel],
        keywords: 'parental controls pin maturity rating age',
        icon: lockIcon,
        onPress: () => push('family'),
      },
      {
        id: 'server',
        title: 'Flux Server',
        section: 'Flux Server & playback',
        value: serverValue,
        keywords: 'server connect url lan remote pair',
        icon: serverIcon,
        onPress: () => push('server'),
      },
      ...(showLibrarySource
        ? [
            {
              id: 'source',
              title: 'Library source',
              section: 'Flux Server & playback',
              value: sourceLabels[preferences.source],
              keywords: 'device server all source',
              icon: libraryIcon,
              onPress: () => (split ? push('general') : setSourceSheet(true)),
            },
          ]
        : []),
      {
        id: 'playback',
        title: 'Playback settings',
        section: 'Flux Server & playback',
        keywords: 'subtitles audio speed skip intro autoplay background seek',
        icon: speedIcon,
        onPress: () => push('playback'),
      },
    ],
    [
      select,
      split,
      hidden.length,
      labFlags,
      pebbly.token,
      preferences.familyLevel,
      preferences.hapticsEnabled,
      preferences.source,
      reviewCount,
      scanning,
      serverValue,
      showLibrarySource,
    ],
  )

  const trimmed = query.trim().toLowerCase()
  const matchesMode =
    (desktop || labFlags.lightMode === true) &&
    trimmed.length > 0 &&
    'appearance theme mode light mode dark mode system'.includes(trimmed)
  const onDockScroll = useDockScroll('settings', trimmed)
  const filteredEntries = useMemo(() => {
    if (!trimmed) return []
    return searchEntries.filter(
      (entry) => (!desktop || entry.id !== 'haptics') && (
        entry.title.toLowerCase().includes(trimmed) ||
        entry.section.toLowerCase().includes(trimmed) ||
        entry.keywords.toLowerCase().includes(trimmed)),
    )
  }, [searchEntries, trimmed])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {desktop ? (
        <View layout={{ height: 4 }} />
      ) : (
        <TabHeader title="Settings" onBack={() => showTab('home')} />
      )}
      <ScrollView
        onScroll={onDockScroll}
        layout={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={desktop}
      >
        <ScrollViewContent
          layout={{
            paddingHorizontal: desktop ? 0 : split ? 12 : metrics.gutter,
            paddingTop: 4,
            paddingBottom: desktop ? 40 : insets.bottom + tabBarHeight + 42,
            gap: split ? 6 : metrics.sectionGap,
          }}
        >
          <View layout={desktop ? { paddingHorizontal: 14 } : undefined}>
            <SearchField
              inputRef={inputRef}
              placeholder="Search settings"
              onChange={setQuery}
              clearable={query.length > 0}
            />
          </View>

          {matchesMode && !split ? <ModePicker /> : null}
          {matchesMode && split ? (
            <SettingsRow title="Appearance" icon={paletteIcon} onPress={() => push('general')} />
          ) : null}
          {trimmed ? (
            filteredEntries.length ? (
              <SettingsGroup>
                {filteredEntries.map((entry, index) => (
                  <SettingsRow
                    key={entry.id}
                    title={entry.title}
                    subtitle={entry.section}
                    value={entry.value}
                    icon={entry.icon}
                    navigation
                    onPress={entry.onPress}
                    last={index === filteredEntries.length - 1}
                  />
                ))}
              </SettingsGroup>
            ) : matchesMode ? null : (
              <EmptyState
                icon={searchIcon}
                title="No matching settings"
                message="Try searching for playback, folders, or updates."
              />
            )
          ) : (
            <>
              {!split ? <AppUpdateSection /> : null}
              {!split && labFlags.lightMode ? <ModePicker /> : null}

              <SettingsSectionLabel>App preferences</SettingsSectionLabel>
              <SettingsGroup>
                {split ? (
                  <SettingsRow
                    title="General"
                    icon={paletteIcon}
                    selected={selectedPage === 'general' || selectedPage === 'homeLayout'}
                    navigation
                    onPress={() => push('general')}
                    last
                  />
                ) : (
                  <>
                    <SettingsRow
                      title="Haptic feedback"
                      icon={slidersIcon}
                      value={preferences.hapticsEnabled ? 'On' : 'Off'}
                      navigation
                      onPress={() => setHapticsSheet(true)}
                    />
                    <SettingsRow
                      title="Customize Home"
                      icon={slidersIcon}
                      navigation
                      onPress={() => push('homeLayout')}
                    />
                    <SettingsRow title={labNames.spoilers} icon={eyeOffIcon} last>
                      <Toggle
                        value={labFlags.spoilers === true}
                        onValueChange={(value) =>
                          updateLabs({ enabled: { ...labFlags, spoilers: value } })
                        }
                      />
                    </SettingsRow>
                  </>
                )}
              </SettingsGroup>

              {people.length && !split ? (
                <>
                  <SettingsSectionLabel>Following</SettingsSectionLabel>
                  <SettingsGroup>
                    {people.map((person, index) => (
                      <SettingsRow
                        key={person.id}
                        title={person.name}
                        value="Unfollow"
                        onPress={() =>
                          updateLabs({ people: people.filter((entry) => entry.id !== person.id) })
                        }
                        last={index === people.length - 1}
                      />
                    ))}
                  </SettingsGroup>
                </>
              ) : null}

              <SettingsSectionLabel>Media on this device</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow
                  title="Media folders"
                  icon={folderIcon}
                  selected={selectedPage === 'folders'}
                  navigation
                  onPress={() => push('folders')}
                />
                <SettingsRow
                  title={scanning ? 'Scanning…' : 'Scan library'}
                  icon={refreshIcon}
                  selected={selectedPage === 'scan'}
                  onPress={
                    split ? () => push('scan') : scanning ? undefined : () => void scanLibrary()
                  }
                />
                <SettingsRow
                  title="Library report"
                  icon={libraryIcon}
                  value={reviewCount ? `${reviewCount} to review` : undefined}
                  selected={selectedPage === 'report'}
                  navigation
                  onPress={() => push('report')}
                />
                <SettingsRow
                  title="Storage"
                  icon={hardDriveIcon}
                  selected={selectedPage === 'storage'}
                  navigation
                  onPress={() => push('storage')}
                />
                <SettingsRow
                  title="Reconnect media"
                  icon={refreshIcon}
                  selected={selectedPage === 'recovery'}
                  navigation
                  onPress={() => push('recovery')}
                  last
                />
              </SettingsGroup>

              <SettingsSectionLabel>Tracking & family</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow
                  title="Metadata"
                  icon={filmIcon}
                  selected={selectedPage === 'metadata'}
                  navigation
                  onPress={() => push('metadata')}
                />
                <SettingsRow
                  title="Hidden titles"
                  icon={eyeOffIcon}
                  value={hidden.length ? String(hidden.length) : undefined}
                  selected={selectedPage === 'hidden'}
                  navigation
                  onPress={() => push('hidden')}
                />
                <SettingsRow
                  title="Pebbly sync"
                  icon={refreshIcon}
                  value={pebbly.token ? 'On' : 'Off'}
                  selected={selectedPage === 'pebbly'}
                  navigation
                  onPress={() => push('pebbly')}
                />
                <SettingsRow
                  title="Kids & family mode"
                  icon={lockIcon}
                  value={familyLevelLabels[preferences.familyLevel]}
                  selected={selectedPage === 'family'}
                  navigation
                  onPress={() => push('family')}
                  last
                />
              </SettingsGroup>

              <SettingsSectionLabel>Playback & sources</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow
                  title="Flux Server"
                  icon={serverIcon}
                  value={split ? undefined : serverValue}
                  selected={selectedPage === 'server'}
                  navigation
                  onPress={() => push('server')}
                />
                {showLibrarySource && !split ? (
                  <SettingsRow
                    title="Library source"
                    icon={libraryIcon}
                    value={sourceLabels[preferences.source]}
                    navigation
                    onPress={() => setSourceSheet(true)}
                  />
                ) : null}
                {!split ? (
                  <SettingsRow title={labNames.handoff} icon={refreshIcon}>
                    <Toggle
                      value={labFlags.handoff === true}
                      onValueChange={(value) =>
                        updateLabs({ enabled: { ...labFlags, handoff: value } })
                      }
                    />
                  </SettingsRow>
                ) : null}
                {labsAvailable ? (
                  <SettingsRow
                    title="Labs"
                    icon={slidersIcon}
                    selected={selectedPage === 'labs'}
                    navigation
                    onPress={() => push('labs')}
                  />
                ) : null}
                <SettingsRow
                  title="Playback settings"
                  icon={speedIcon}
                  selected={selectedPage === 'playback'}
                  navigation
                  onPress={() => push('playback')}
                  last
                />
              </SettingsGroup>

              {split ? (
                <>
                  <SettingsSectionLabel>About</SettingsSectionLabel>
                  <SettingsGroup>
                    <SettingsRow
                      title="About & updates"
                      icon={downloadIcon}
                      selected={selectedPage === 'about'}
                      navigation
                      onPress={() => push('about')}
                      last
                    />
                  </SettingsGroup>
                </>
              ) : null}
            </>
          )}

          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet
        open={hapticsSheet}
        title="Haptic feedback"
        onClose={() => setHapticsSheet(false)}
      >
        <HapticsSettings />
      </BottomSheet>
      <BottomSheet
        menu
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
