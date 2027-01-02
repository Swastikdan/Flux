import { desktop } from '@/desktop'
import { Platform } from 'nitro-ui-core'
import { metrics } from '@/layout-metrics'
import { SettingsDetail } from '@/screens/SettingsPageScreen'
import { useViewSize } from '@/responsive'
import {
  ScrollView,
  ScrollViewContent,
  View,
  useKeyboardInset,
  useSafeAreaInsets,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { Fragment, useContext, useMemo, useRef, useState } from 'react'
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
import { HapticsSettings } from '@/components/HapticsSettings'
import { AppUpdateSection } from '@/components/AppUpdateSection'
import { familyLevelLabels } from '@/family'
import { themes } from '@/theme'
import { triggerHaptic } from '@/haptics'
import { labNames, updateLabs, useLabs } from '@/labs'
import type { SettingsPage } from '@/navigation'
import { SettingsNavContext, settingsParents, useOpenSettings } from '@/settings-nav'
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
  const paneNav = useMemo(() => ({ page, select }), [page, select])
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
          <SettingsNavContext.Provider value={paneNav}>
            <SettingsDetail page={page} />
          </SettingsNavContext.Provider>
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
  const keyboardInset = useKeyboardInset()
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
        id: 'appearance',
        title: 'Appearance',
        section: 'App preferences',
        value: themes[preferences.theme].label,
        keywords: 'theme accent colour color dark',
        icon: paletteIcon,
        onPress: () => push(split ? 'general' : 'appearance'),
      },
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
                : 'experimental find movies shows local videos library backup restore smart downloads wifi next episode share tv',
              icon: slidersIcon,
              onPress: () => push('labs'),
            },
          ]
        : []),
      {
        id: 'about',
        title: 'About & updates',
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
        section: 'Playback & sources',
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
              section: 'Playback & sources',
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
        section: 'Playback & sources',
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
      preferences.theme,
      reviewCount,
      scanning,
      serverValue,
      showLibrarySource,
    ],
  )

  const sidebarGroups: {
    label: string
    pages: { page: SettingsPage; title: string; icon: typeof searchIcon; value?: string }[]
  }[] = [
    {
      label: 'App',
      pages: [
        { page: 'about', title: 'About & updates', icon: downloadIcon },
        { page: 'general', title: 'General', icon: paletteIcon },
        { page: 'playback', title: 'Playback', icon: speedIcon },
        {
          page: 'family',
          title: 'Kids & family',
          icon: lockIcon,
          value: familyLevelLabels[preferences.familyLevel],
        },
      ],
    },
    {
      label: 'Library',
      pages: [
        { page: 'folders', title: 'Media folders', icon: folderIcon },
        {
          page: 'report',
          title: 'Library report',
          icon: libraryIcon,
          value: reviewCount ? `${reviewCount} to review` : undefined,
        },
        { page: 'metadata', title: 'Metadata', icon: filmIcon },
        {
          page: 'hidden',
          title: 'Hidden titles',
          icon: eyeOffIcon,
          value: hidden.length ? String(hidden.length) : undefined,
        },
      ],
    },
    {
      label: 'Connections',
      pages: [
        { page: 'server', title: 'Flux Server', icon: serverIcon },
        {
          page: 'pebbly',
          title: 'Pebbly sync',
          icon: refreshIcon,
          value: pebbly.token ? 'On' : 'Off',
        },
      ],
    },
    ...(labsAvailable
      ? [{ label: 'Other', pages: [{ page: 'labs' as const, title: 'Labs', icon: slidersIcon }] }]
      : []),
  ]

  const trimmed = query.trim().toLowerCase()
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
            paddingBottom: desktop ? 40 : insets.bottom + Math.max(keyboardInset, tabBarHeight) + 42,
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
            ) : (
              <EmptyState
                icon={searchIcon}
                title="No matching settings"
                message="Try searching for playback, folders, or updates."
              />
            )
          ) : split ? (
            sidebarGroups.map((group) => (
              <Fragment key={group.label}>
                <SettingsSectionLabel>{group.label}</SettingsSectionLabel>
                <SettingsGroup>
                  {group.pages.map((entry) => (
                    <SettingsRow
                      key={entry.page}
                      title={entry.title}
                      icon={entry.icon}
                      value={entry.value}
                      selected={entry.page === (settingsParents[selectedPage!] ?? selectedPage)}
                      onPress={() => push(entry.page)}
                    />
                  ))}
                </SettingsGroup>
              </Fragment>
            ))
          ) : (
            <>
              <AppUpdateSection />

              <SettingsSectionLabel>App preferences</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow
                  title="Appearance"
                  icon={paletteIcon}
                  value={themes[preferences.theme].label}
                  navigation
                  onPress={() => push('appearance')}
                />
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
              </SettingsGroup>

              {people.length ? (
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
                  navigation
                  onPress={() => push('folders')}
                />
                <SettingsRow
                  title={scanning ? 'Scanning…' : 'Scan library'}
                  icon={refreshIcon}
                  onPress={scanning ? undefined : () => void scanLibrary()}
                />
                <SettingsRow
                  title="Library report"
                  icon={libraryIcon}
                  value={reviewCount ? `${reviewCount} to review` : undefined}
                  navigation
                  onPress={() => push('report')}
                />
                <SettingsRow
                  title="Storage"
                  icon={hardDriveIcon}
                  navigation
                  onPress={() => push('storage')}
                />
                <SettingsRow
                  title="Reconnect media"
                  icon={refreshIcon}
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
                  navigation
                  onPress={() => push('metadata')}
                />
                <SettingsRow
                  title="Hidden titles"
                  icon={eyeOffIcon}
                  value={hidden.length ? String(hidden.length) : undefined}
                  navigation
                  onPress={() => push('hidden')}
                />
                <SettingsRow
                  title="Pebbly sync"
                  icon={refreshIcon}
                  value={pebbly.token ? 'On' : 'Off'}
                  navigation
                  onPress={() => push('pebbly')}
                />
                <SettingsRow
                  title="Kids & family mode"
                  icon={lockIcon}
                  value={familyLevelLabels[preferences.familyLevel]}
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
                  value={serverValue}
                  navigation
                  onPress={() => push('server')}
                />
                {showLibrarySource ? (
                  <SettingsRow
                    title="Library source"
                    icon={libraryIcon}
                    value={sourceLabels[preferences.source]}
                    navigation
                    onPress={() => setSourceSheet(true)}
                  />
                ) : null}
                <SettingsRow title={labNames.handoff} icon={refreshIcon}>
                  <Toggle
                    value={labFlags.handoff === true}
                    onValueChange={(value) =>
                      updateLabs({ enabled: { ...labFlags, handoff: value } })
                    }
                  />
                </SettingsRow>
                {labsAvailable ? (
                  <SettingsRow
                    title="Labs"
                    icon={slidersIcon}
                    navigation
                    onPress={() => push('labs')}
                  />
                ) : null}
                <SettingsRow
                  title="Playback settings"
                  icon={speedIcon}
                  navigation
                  onPress={() => push('playback')}
                  last
                />
              </SettingsGroup>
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
