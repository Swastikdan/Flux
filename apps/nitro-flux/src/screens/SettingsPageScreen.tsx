import { Linking } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import downloadIcon from '../assets/icons/download.svg'
import refreshIcon from '../assets/icons/refresh.svg'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { Chip, CircleButton, PrimaryButton, SecondaryButton, SegmentedControl } from '../components/Buttons'
import { FluxMark } from '../components/Brand'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { BottomSheet, SheetRow } from '../components/BottomSheet'
import { SyncScreen } from './SyncScreen'
import { WatchingModeFlow } from './OnboardingScreen'
import { PageHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import { Text } from '../components/Text'
import { Toggle } from '../components/Toggle'
import {
  getTitle,
  type Title,
} from '../data/catalog'
import {
  familyLevelDescriptions,
  familyLevelLabels,
  familyLevels,
  familyRegionLabel,
  familyRegions,
  hashFamilyPin,
  verifyFamilyPin,
  type FamilyLevel,
} from '../family'
import licenses from '../data/open-source-licenses.json'
import { scannedTitleId } from '../local-library'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { clearOnlineCache, testTmdbConnection } from '../online'
import { useApp, type Preferences, type ThemePreference } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const titles: Record<SettingsPage, string> = {
  'watching-mode': 'Watching mode',
  appearance: 'Appearance',
  playback: 'Playback',
  family: 'Kids & family',
  hidden: 'Hidden titles',
  folders: 'Media folders',
  metadata: 'Metadata & markers',
  sync: 'Sync',
  downloads: 'Online downloads',
  'download-accounts': 'Download accounts',
  report: 'Library report',
  scan: 'Scan library',
  licenses: 'Open Source Licenses',
  about: 'About Flux',
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

const metadataLanguages: [string, string][] = [
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['hi-IN', 'Hindi (India)'],
  ['ja-JP', 'Japanese'],
  ['ko-KR', 'Korean'],
  ['fr-FR', 'French'],
  ['es-ES', 'Spanish'],
]

const metadataRegions: [string, string][] = [
  ['US', 'United States'],
  ['IN', 'India'],
  ['GB', 'United Kingdom'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['JP', 'Japan'],
]

const posterSizes: [Preferences['posterSize'], string][] = [
  ['w342', '342 px wide'],
  ['w500', '500 px wide'],
  ['w780', '780 px wide'],
  ['original', 'Original size'],
]

function optionLabel(options: [string, string][], value: string) {
  return options.find(([option]) => option === value)?.[1] ?? value
}

export function SettingsPageScreen({ route }: { route: { params: { page: SettingsPage } } }) {
  const page = route.params.page
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  if (page === 'watching-mode') return <WatchingModeFlow onClose={() => navigation.goBack()} />
  if (page === 'report') return <ReportPage />
  if (page === 'folders') return <FoldersPage />
  if (page === 'licenses') return <LicensesPage />
  if (page === 'downloads' || page === 'download-accounts') return <DownloadsUnavailable page={page} />
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title={titles[page]}
        subtitle={page === 'family'
          ? 'Titles above the limit are hidden and blocked. Changes are PIN-protected.'
          : undefined}
        onBack={() => navigation.goBack()}
      />
      <PageBody page={page} />
    </View>
  )
}

function DownloadsUnavailable({ page }: { page: 'downloads' | 'download-accounts' }) {
  const colors = useColors()
  const navigation = useNavigation<Stack>()
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={page === 'downloads' ? 'Online downloads' : 'Download accounts'} onBack={() => navigation.goBack()} />
      <EmptyState
        icon={downloadIcon}
        title={page === 'downloads' ? 'Online downloads are unavailable in Flux Beta' : 'Download accounts are unavailable in Flux Beta'}
        message="Downloads need the Movy account and download engine, which this build does not include. Streaming still works."
      />
    </View>
  )
}

function LicensesPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<Stack>()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<(typeof licenses)[number] | null>(null)
  const normalized = query.trim().toLowerCase()
  const filtered = normalized
    ? licenses.filter((entry) => `${entry.name} ${entry.version} ${entry.license}`.toLowerCase().includes(normalized))
    : licenses
  const licenseTypes = new Set(licenses.map((entry) => entry.license)).size
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title={selected ? selected.name : 'Open Source Licenses'}
        subtitle={selected
          ? `${selected.version} · ${selected.license}`
          : `${licenses.length} packages · ${licenseTypes} license types`}
        onBack={selected ? () => setSelected(null) : () => navigation.goBack()}
      />
      {selected ? (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
            <SettingsGroup>
              <SettingsRow
                title="Project website"
                subtitle={selected.url.replace(/^https?:\/\//, '')}
                navigation
                onPress={() => { void Linking.openURL(selected.url).catch(() => {}) }}
                last
              />
            </SettingsGroup>
            {selected.modifications ? <Notice message={selected.modifications} /> : null}
            {selected.notices.map((notice, index) => (
              <View key={`${notice.file}-${index}`} layout={{ gap: 8, padding: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                <Text weight="bold" fontSize={13} color={colors.muted}>{notice.file}</Text>
                <Text weight="regular" fontSize={13} lineHeight={20} color={colors.ink}>{notice.text}</Text>
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
      ) : (
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 8 }}>
            <TextInput
              defaultValue=""
              placeholder={`Search ${licenses.length} packages or licenses`}
              onTextChanged={(change) => setQuery(change.text)}
              layout={{ height: 48, paddingHorizontal: 16 }}
              style={{ background: colors.surface, cornerRadius: 12 }}
            />
            <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted}>
              {normalized ? `${filtered.length} matching packages` : 'Search by package or license type.'}
            </Text>
            {filtered.map((entry) => (
              <SettingsRow
                key={`${entry.name}@${entry.version}`}
                title={entry.name}
                subtitle={`${entry.version} · ${entry.license}`}
                navigation
                onPress={() => setSelected(entry)}
                last
              />
            ))}
            {!filtered.length ? <Text fontSize={14} color={colors.muted}>No matching projects.</Text> : null}
            <SettingsSectionLabel>Attribution</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow
                title="Metadata by TMDB"
                subtitle="The Movie Database"
                navigation
                onPress={() => { void Linking.openURL('https://www.themoviedb.org').catch(() => {}) }}
                last
              />
            </SettingsGroup>
            <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </Text>
          </ScrollViewContent>
        </ScrollView>
      )}
    </View>
  )
}

function FoldersPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<Stack>()
  const { libraryRoots, addLibraryFolder, removeLibraryFolder } = useApp()
  const [openFolder, setOpenFolder] = useState<string | null>(null)
  const [showFiles, setShowFiles] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const folder = libraryRoots.find((entry) => entry.uri === openFolder)
  const add = async () => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (await addLibraryFolder()) setMessage('Folder scanned and added.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title={folder ? folder.name : 'Media folders'}
        subtitle={folder
          ? `${folder.files.length} ${folder.files.length === 1 ? 'title' : 'titles'} · ${folder.files.length} ${folder.files.length === 1 ? 'file' : 'files'}`
          : 'Videos stay in their original folders.'}
        onBack={folder
          ? () => {
            if (showFiles) setShowFiles(false)
            else setOpenFolder(null)
          }
          : () => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 12 }}>
          {!folder ? (
            <>
              <PrimaryButton label={busy ? 'Opening folder picker…' : 'Add media folder'} disabled={busy} onPress={() => void add()} />
              <SettingsGroup>
                {libraryRoots.map((root, index) => (
                  <SettingsRow
                    key={root.uri}
                    title={root.name}
                    subtitle={`${root.files.length} ${root.files.length === 1 ? 'title' : 'titles'} · ${root.files.length} ${root.files.length === 1 ? 'file' : 'files'}`}
                    navigation
                    onPress={() => {
                      setShowFiles(false)
                      setOpenFolder(root.uri)
                    }}
                    last={index === libraryRoots.length - 1}
                  />
                ))}
              </SettingsGroup>
              {!libraryRoots.length ? (
                <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
                  Add a media folder and Flux will bring your movies and shows together here.
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <SettingsGroup>
                {!showFiles ? (
                  <SettingsRow
                    title="All files"
                    subtitle={`${folder.files.length} videos in this folder`}
                    navigation
                    onPress={() => setShowFiles(true)}
                  />
                ) : null}
                {folder.files.map((file, index) => (
                  <SettingsRow
                    key={file.uri}
                    title={showFiles ? file.name : file.name.replace(/\.[^.]+$/, '')}
                    subtitle={showFiles ? undefined : folder.name}
                    value={showFiles ? formatSize(file.size || 0) : undefined}
                    navigation
                    onPress={() => navigation.navigate('Title', { id: scannedTitleId(file.uri) })}
                    last={index === folder.files.length - 1}
                  />
                ))}
              </SettingsGroup>
              {!folder.files.length ? (
                <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
                  No videos in this folder yet.
                </Text>
              ) : null}
              <PrimaryButton label={busy ? 'Opening folder picker…' : 'Add media folder'} disabled={busy} onPress={() => void add()} />
              <SecondaryButton label="Remove from the library" disabled={busy} onPress={() => setConfirmRemove(true)} />
            </>
          )}
          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={confirmRemove} title="Remove folder?" onClose={() => setConfirmRemove(false)}>
        <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 12 }}>
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
            Your original videos will stay untouched.
          </Text>
          <PrimaryButton label="Remove" onPress={() => {
            if (openFolder) removeLibraryFolder(openFolder)
            setConfirmRemove(false)
            setOpenFolder(null)
          }} />
          <SecondaryButton label="Cancel" onPress={() => setConfirmRemove(false)} />
        </View>
      </BottomSheet>
    </View>
  )
}

function PageBody({ page }: { page: SettingsPage }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<Stack>()
  const {
    preferences,
    setPreference,
    hidden,
    hiddenSnapshots,
    toggleHidden,
  } = useApp()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [familySheet, setFamilySheet] = useState<'level' | 'region' | null>(null)
  const [pinRequest, setPinRequest] = useState<{
    mode: 'set' | 'verify'
    change: {
      familyLevel?: FamilyLevel
      familyBlockUnrated?: boolean
      familyRegion?: string
      familyPin?: string
    }
  } | null>(null)
  const [pin, setPin] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [pinError, setPinError] = useState('')
  const [metadataPicker, setMetadataPicker] = useState<'language' | 'region' | 'posterSize' | null>(null)
  const applyFamilyChange = (change: {
    familyLevel?: FamilyLevel
    familyBlockUnrated?: boolean
    familyRegion?: string
    familyPin?: string
  }) => {
    if (change.familyLevel !== undefined) setPreference('familyLevel', change.familyLevel)
    if (change.familyBlockUnrated !== undefined) setPreference('familyBlockUnrated', change.familyBlockUnrated)
    if (change.familyRegion !== undefined) setPreference('familyRegion', change.familyRegion)
    if (change.familyPin !== undefined) setPreference('familyPin', change.familyPin)
  }
  const requestFamilyChange = (change: {
    familyLevel?: FamilyLevel
    familyBlockUnrated?: boolean
    familyRegion?: string
  }) => {
    if (preferences.familyPin) {
      setPin('')
      setPinConfirm('')
      setPinError('')
      setPinRequest({ mode: 'verify', change })
    } else if (preferences.familyLevel !== 'off' || change.familyLevel !== undefined) {
      setPin('')
      setPinConfirm('')
      setPinError('')
      setPinRequest({ mode: 'set', change })
    } else {
      applyFamilyChange(change)
    }
  }
  if (page === 'appearance') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
          <AppearanceSelector value={preferences.theme} onChange={(value: ThemePreference) => setPreference('theme', value)} />
          <SettingsGroup>
            <SettingsRow title="System" selected={preferences.theme === 'system'} onPress={() => setPreference('theme', 'system')} />
            <SettingsRow title="Light" selected={preferences.theme === 'light'} onPress={() => setPreference('theme', 'light')} />
            <SettingsRow title="Dark" selected={preferences.theme === 'dark'} onPress={() => setPreference('theme', 'dark')} last />
          </SettingsGroup>
          <Notice message="Appearance follows the system until you pick Light or Dark. The player always uses a dark interface." />
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'playback') return <PlaybackSettings />

  if (page === 'family') {
    return (
      <View layout={{ flex: 1 }}>
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
            <SettingsSectionLabel>Maturity limit</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow
                title="Kids & family mode"
                value={familyLevelLabels[preferences.familyLevel]}
                navigation
                onPress={() => setFamilySheet('level')}
              />
              <SettingsRow title="Block unrated titles">
                <Toggle
                  value={preferences.familyBlockUnrated}
                  onValueChange={(value) => requestFamilyChange({ familyBlockUnrated: value })}
                />
              </SettingsRow>
              <SettingsRow
                title="Rating system"
                value={familyRegionLabel(preferences.familyRegion)}
                navigation
                onPress={() => setFamilySheet('region')}
                last
              />
            </SettingsGroup>
            <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
              {familyLevelDescriptions[preferences.familyLevel]}
            </Text>
          </ScrollViewContent>
        </ScrollView>
        <BottomSheet open={familySheet !== null} title={familySheet === 'region' ? 'Rating system' : 'Kids & family mode'} onClose={() => setFamilySheet(null)}>
          {familySheet === 'region' ? (
            <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8, paddingBottom: 12 }}>
              {familyRegions.map(([code, label]) => (
                <Chip
                  key={code}
                  label={label}
                  selected={preferences.familyRegion === code}
                  onPress={() => {
                    setFamilySheet(null)
                    if (code !== preferences.familyRegion) requestFamilyChange({ familyRegion: code })
                  }}
                />
              ))}
            </View>
          ) : (
            <View layout={{ paddingBottom: 8 }}>
              {familyLevels.map((level) => (
                <SheetRow
                  key={level}
                  label={familyLevelLabels[level]}
                  role="radio"
                  active={preferences.familyLevel === level}
                  onPress={() => {
                    setFamilySheet(null)
                    if (level !== preferences.familyLevel) requestFamilyChange({ familyLevel: level })
                  }}
                />
              ))}
            </View>
          )}
        </BottomSheet>
        <BottomSheet
          open={pinRequest !== null}
          title={pinRequest?.mode === 'set' ? 'Set a family PIN' : 'Enter family PIN'}
          onClose={() => setPinRequest(null)}
        >
          <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 12 }}>
            <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
              {pinRequest?.mode === 'set' ? 'Protect your family settings.' : 'Confirm this change.'}
            </Text>
            <TextInput
              key={`${pinRequest?.mode ?? 'pin'}-pin`}
              defaultValue=""
              placeholder="4–6 digit PIN"
              onTextChanged={(change) => setPin(change.text)}
              layout={{ height: 52, paddingHorizontal: 16 }}
              style={{ background: colors.surface, cornerRadius: 14 }}
            />
            {pinRequest?.mode === 'set' ? (
              <TextInput
                key="pin-confirm"
                defaultValue=""
                placeholder="Confirm PIN"
                onTextChanged={(change) => setPinConfirm(change.text)}
                layout={{ height: 52, paddingHorizontal: 16 }}
                style={{ background: colors.surface, cornerRadius: 14 }}
              />
            ) : null}
            {pinError ? <Text weight="medium" fontSize={13} color={colors.danger}>{pinError}</Text> : null}
            {pinRequest?.mode === 'verify' ? (
              <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                Forgot your PIN? Clear Flux’s app data to reset it.
              </Text>
            ) : null}
            <PrimaryButton label={pinRequest?.mode === 'set' ? 'Save PIN' : 'Confirm'} onPress={() => {
              if (!pinRequest) return
              if (!/^\d{4,6}$/.test(pin)) {
                setPinError('Enter a 4–6 digit PIN.')
                return
              }
              if (pinRequest.mode === 'verify') {
                if (!verifyFamilyPin(pin, preferences.familyPin)) {
                  setPinError('That PIN is incorrect.')
                  return
                }
                applyFamilyChange(pinRequest.change)
              } else {
                if (pin !== pinConfirm) {
                  setPinError('The PINs do not match.')
                  return
                }
                applyFamilyChange({ ...pinRequest.change, familyPin: hashFamilyPin(pin) })
              }
              setPinRequest(null)
            }} />
          </View>
        </BottomSheet>
      </View>
    )
  }

  if (page === 'hidden') {
    const items = hidden.map((id) => {
      const title = getTitle(id)
      const snapshot = hiddenSnapshots[id]
      return {
        id,
        name: title?.name ?? snapshot?.name ?? 'Title unavailable',
        year: title?.year ?? snapshot?.year ?? 0,
        kind: title?.kind ?? snapshot?.kind ?? 'movie' as const,
        posterPath: title?.posterPath ?? snapshot?.posterPath ?? '',
      }
    })
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12, flexGrow: 1 }}>
          {hidden.length ? (
            <>
              <SettingsGroup>
                {items.map((title) => (
              <View key={title.id} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }} style={{ background: colors.surface, cornerRadius: 16 }}>
                <Poster title={title} width={46} height={69} radius={8} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink}>{title.name}</Text>
                  <Text weight="regular" fontSize={12} color={colors.muted}>{`${title.year} · ${title.kind === 'series' ? 'TV' : 'Movie'}`}</Text>
                </View>
                <Chip label="Restore" onPress={() => toggleHidden(title.id)} />
              </View>
                ))}
              </SettingsGroup>
              <SecondaryButton label={`Restore all ${hidden.length === 1 ? 'title' : 'titles'}`}
                onPress={() => hidden.forEach(toggleHidden)} />
            </>
          ) : (
            <EmptyState title="No hidden titles" message="To hide a title, choose “Remove this title” from its menu." />
          )}
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'metadata') {
    const pickerOptions = metadataPicker === 'language'
      ? metadataLanguages
      : metadataPicker === 'region'
        ? metadataRegions
        : posterSizes
    const pickerValue = metadataPicker === 'language'
      ? preferences.metadataLanguage
      : metadataPicker === 'region'
        ? preferences.metadataRegion
        : preferences.posterSize
    const pickerTitle = metadataPicker === 'language'
      ? 'Metadata language'
      : metadataPicker === 'region'
        ? 'Region'
        : 'Poster image size'
    return (
      <View layout={{ flex: 1 }}>
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
            <SettingsSectionLabel>TMDB metadata</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="TMDB connection" subtitle="Bundled with this app" />
              <SettingsRow
                title="Metadata language"
                subtitle={optionLabel(metadataLanguages, preferences.metadataLanguage)}
                navigation
                onPress={() => setMetadataPicker('language')}
              />
              <SettingsRow
                title="Region"
                subtitle={optionLabel(metadataRegions, preferences.metadataRegion)}
                navigation
                onPress={() => setMetadataPicker('region')}
              />
              <SettingsRow
                title="Poster image size"
                subtitle={optionLabel(posterSizes as [string, string][], preferences.posterSize)}
                navigation
                onPress={() => setMetadataPicker('posterSize')}
              />
              <SettingsRow
                title={busy ? 'Refreshing metadata & artwork…' : 'Refresh metadata & artwork'}
                subtitle="Apply language, region and poster size to saved titles"
                onPress={busy ? undefined : () => {
                  clearOnlineCache()
                  setMessage('Metadata refreshed. Check Library report for any titles needing attention.')
                }}
              />
              <SettingsRow
                title="Clear TMDB response cache"
                subtitle="Keep your library, artwork and watch progress"
                onPress={() => {
                  clearOnlineCache()
                  setMessage('TMDB response cache cleared.')
                }}
              />
              <SettingsRow
                title="Test TMDB connection"
                onPress={busy ? undefined : () => {
                  setBusy(true)
                  setMessage('')
                  void testTmdbConnection()
                    .then(() => setMessage('Connected to TMDB.'))
                    .catch(() => setMessage('Could not reach TMDB.'))
                    .finally(() => setBusy(false))
                }}
                last
              />
            </SettingsGroup>
            <SettingsSectionLabel>Intro, recap & credits</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow
                title="Community skip markers"
                subtitle="Save intro, recap and credit timings from IntroDB for offline playback"
              >
                <Toggle
                  value={preferences.markersEnabled}
                  onValueChange={(value) => setPreference('markersEnabled', value)}
                />
              </SettingsRow>
              <SettingsRow
                title="Refresh markers now"
                subtitle="Saved markers are refreshed with every library scan"
                onPress={!preferences.markersEnabled ? undefined : () => setMessage('No saved markers yet.')}
                last
              />
            </SettingsGroup>
            {message ? <Notice message={message} /> : null}
          </ScrollViewContent>
        </ScrollView>
        <BottomSheet open={metadataPicker !== null} title={pickerTitle} onClose={() => setMetadataPicker(null)}>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8, paddingBottom: 12 }}>
            {pickerOptions.map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                selected={pickerValue === value}
                onPress={() => {
                  if (metadataPicker === 'language') setPreference('metadataLanguage', value)
                  else if (metadataPicker === 'region') setPreference('metadataRegion', value)
                  else setPreference('posterSize', value as Preferences['posterSize'])
                  setMetadataPicker(null)
                }}
              />
            ))}
          </View>
        </BottomSheet>
      </View>
    )
  }

  if (page === 'sync') return <SyncScreen />

  if (page === 'scan') return <ScanPage />

  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
        <View layout={{ alignItems: 'center', gap: 8, paddingVertical: 18 }}>
          <FluxMark size={54} />
          <Text weight="black" fontSize={34} color={colors.ink}>Flux Beta</Text>
        </View>
        <Text weight="regular" fontSize={14} lineHeight={22} color={colors.muted} textAlign="center">
          A native reimplementation of the Flux mobile app. Your library, watchlist and progress live on this device, and your server stays yours.
        </Text>
        <SettingsGroup>
          <SettingsRow title="NitroUI" value="0.3.0" />
          <SettingsRow title="Renderer" value="native" />
          <SettingsRow title="Platform" value="iOS & Android" last />
        </SettingsGroup>
        <Notice message="Metadata and artwork are provided by TMDB. Your library, watchlist and progress stay on this device." />
      </ScrollViewContent>
    </ScrollView>
  )
}

function PlaybackSettings() {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference } = useApp()
  const [picker, setPicker] = useState<'seek' | 'audioLanguage' | 'subtitleLanguage' | null>(null)
  const languageLabel = picker === 'audioLanguage' ? 'Preferred audio language' : 'Preferred subtitle language'
  const languages = ['File default', 'English', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Hindi', 'Bengali', 'Japanese', 'Korean', 'Chinese', 'Arabic', 'Russian']
  const hasLocal = preferences.mode !== 'online'
  const hasOnline = preferences.mode !== 'local'

  return (
    <View layout={{ flex: 1 }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          {hasLocal ? <>
            <SettingsSectionLabel>Seeking</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Skip forward & backward" value={`${preferences.seekSeconds} seconds`} onPress={() => setPicker('seek')} />
            </SettingsGroup>
            <SettingsSectionLabel>Audio and subtitles</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Preferred audio language" navigation value={preferences.audioLanguage} onPress={() => setPicker('audioLanguage')} />
              <SettingsRow title="Automatic subtitles">
                <Toggle value={preferences.autoSubtitles} onValueChange={(value) => setPreference('autoSubtitles', value)} />
              </SettingsRow>
              <SettingsRow title="Preferred subtitle language" navigation value={preferences.subtitleLanguage} onPress={() => setPicker('subtitleLanguage')} />
            </SettingsGroup>
            <SettingsSectionLabel>Playback behavior</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Automatically skip marked sections">
                <Toggle value={preferences.autoSkip} onValueChange={(value) => setPreference('autoSkip', value)} />
              </SettingsRow>
              <SettingsRow title="Background play">
                <Toggle value={preferences.backgroundPlay} onValueChange={(value) => setPreference('backgroundPlay', value)} />
              </SettingsRow>
              <SettingsRow title="Play next episode">
                <Toggle value={preferences.autoNext} onValueChange={(value) => setPreference('autoNext', value)} />
              </SettingsRow>
            </SettingsGroup>
          </> : null}
          {hasOnline ? <>
            <SettingsSectionLabel>Online playback</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Autoplay online">
                <Toggle value={preferences.onlineAutoplay} onValueChange={(value) => setPreference('onlineAutoplay', value)} />
              </SettingsRow>
              <SettingsRow title="Online episode picker">
                <Toggle value={preferences.onlineEpisodeSelector} onValueChange={(value) => setPreference('onlineEpisodeSelector', value)} />
              </SettingsRow>
            </SettingsGroup>
            <SettingsSectionLabel>Downloads</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Online downloads" icon={downloadIcon} navigation onPress={() => navigation.push('SettingsPage', { page: 'downloads' })} />
              <SettingsRow title="Download accounts" navigation onPress={() => navigation.push('SettingsPage', { page: 'download-accounts' })} />
            </SettingsGroup>
          </> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={picker !== null} title={picker === 'seek' ? 'Seek duration' : languageLabel} onClose={() => setPicker(null)}>
        {picker === 'seek' ? [5, 10, 15, 20, 30, 60].map((seconds) => (
          <SheetRow key={seconds} label={`${seconds} seconds`} role="radio" active={preferences.seekSeconds === seconds} onPress={() => {
            setPreference('seekSeconds', seconds)
            setPicker(null)
          }} />
        )) : picker ? (
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 8, paddingBottom: 12 }}>
            {languages.map((language) => (
              <Chip
                key={language}
                label={language}
                selected={preferences[picker] === language}
                onPress={() => {
                  setPreference(picker, language)
                  setPicker(null)
                }}
              />
            ))}
          </View>
        ) : null}
      </BottomSheet>
    </View>
  )
}

function ReportPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<Stack>()
  const { addLibraryFolder, libraryRoots, localTitles } = useApp()
  const [filter, setFilter] = useState<'all' | 'review' | 'files'>('all')
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState('')
  const titles = filter === 'review' ? localTitles.filter((title) => !title.tmdbId) : localTitles
  const files = libraryRoots.flatMap((folder) => folder.files.map((file) => ({ ...file, folder: folder.name })))
  const add = async () => {
    setAdding(true)
    setMessage('')
    try {
      await addLibraryFolder()
    } catch {
      setMessage('Could not add this media folder.')
    } finally {
      setAdding(false)
    }
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Library report" onBack={() => navigation.goBack()} right={
        <Chip label={adding ? 'Adding…' : '+ Add'} selected onPress={() => { if (!adding) void add() }} />
      } />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Text fontSize={13} color={colors.muted}>Manage videos and title matches.</Text>
          <PrimaryButton label="Reconnect missing folders or files" onPress={() => navigation.push('LibraryRecovery')} />
          <SegmentedControl
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All titles (${localTitles.length})` },
              { value: 'review', label: 'Review' },
              { value: 'files', label: 'Files' },
            ]}
          />
          {message ? <Notice message={message} /> : null}
          {filter === 'files' ? files.map((file) => (
            <SettingsRow key={file.uri} title={file.name} subtitle={file.folder} value={formatSize(file.size)} />
          )) : titles.map((title) => (
            <Pressable
              key={title.id}
              onPress={() => navigation.push('Title', { id: title.id })}
              layout={{ flexDirection: 'row', gap: 14, padding: 12 }}
              style={{ background: colors.surface, cornerRadius: 14 }}
            >
              <Poster title={title} width={58} height={87} radius={6} />
              <View layout={{ flex: 1, gap: 4, justifyContent: 'center' }}>
                <Text weight="bold" fontSize={16} color={colors.ink} numberOfLines={2}>{title.name}</Text>
                <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                  {`${title.kind === 'series' ? 'TV show' : 'Movie'}${title.year ? ` · ${title.year}` : ''}`}
                </Text>
                <Text weight="regular" fontSize={12} lineHeight={18} color={title.tmdbId ? colors.muted : colors.amber}>
                  {title.tmdbId ? 'Identified with TMDB' : 'Choose the correct title'}
                </Text>
              </View>
            </Pressable>
          ))}
          {(filter === 'files' ? files.length === 0 : titles.length === 0) ? (
            <Text fontSize={14} lineHeight={21} color={colors.muted}>
              {filter === 'review'
                ? 'No titles need attention.'
                : 'No titles yet. Add a video here, or connect a folder in Settings.'}
            </Text>
          ) : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

function ScanPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { libraryRoots, refreshLibrary } = useApp()
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const scan = async (uri?: string) => {
    if (scanning) return
    setScanning(true)
    setMessage('')
    try {
      const result = await refreshLibrary(uri)
      setMessage(`${result.scanned} folders scanned · ${result.videos} videos · ${result.unavailable.length} unavailable`)
    } catch {
      setMessage('Could not scan the selected folders.')
    } finally {
      setScanning(false)
    }
  }
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 16 }}>
        <SettingsGroup>
          {libraryRoots.map((folder, index) => (
            <SettingsRow key={folder.uri} title={folder.name} subtitle="Movies & shows" last={index === libraryRoots.length - 1}>
              <CircleButton icon={refreshIcon} onPress={() => scan(folder.uri)} size={44} iconSize={20} background={colors.elevated} />
            </SettingsRow>
          ))}
        </SettingsGroup>
        {!libraryRoots.length ? <Notice message="Connect a media folder in Settings to scan it here." /> : null}
        <PrimaryButton label={scanning ? 'Scanning…' : 'Scan all'} disabled={scanning || !libraryRoots.length} onPress={() => scan()} />
        {message ? <Notice message={message} /> : null}
      </ScrollViewContent>
    </ScrollView>
  )
}
