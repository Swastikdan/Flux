import { desktop, fieldHeight, pageGutter, tv, useRemoteKeys } from '@/desktop'
import { DesktopHeaderContext } from '@/desktop-header'
import { sourceLabels } from '@/library-source'
import { settingsParents, useOpenSettings } from '@/settings-nav'
import { LibraryRecoveryScreen } from '@/screens/LibraryRecoveryScreen'
import { ServerConnectScreen } from '@/screens/ServerConnectScreen'
import { StorageScreen } from '@/screens/StorageScreen'
import { FluxStorage } from 'app-fluxstorage'
import { HomeLayoutSettings, HomeSections, LabsSettings } from '@/screens/LabsSettings'
import { RESUME_ROUTE_KEY } from '@/resume-state'
import { metrics } from '@/layout-metrics'
import { openWebURL } from '@/links'
import { Platform } from 'nitro-ui-core'
import {
  List,
  View,
  ListDataSource,
  useKeyboardInset,
  useSafeAreaInsets,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { Fragment, useContext, useEffect, useMemo, useRef, useState, version as reactVersion } from 'react'
import chevronLeftIcon from '@/assets/icons/chevron-left.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import libraryIcon from '@/assets/icons/library.svg'
import moreIcon from '@/assets/icons/more.svg'
import plusIcon from '@/assets/icons/plus.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import { AppearancePicker } from '@/components/AppearancePicker'
import { AppUpdateSection } from '@/components/AppUpdateSection'
import { FormInput } from '@/components/FormInput'
import { HapticsSettings } from '@/components/HapticsSettings'
import { labNames, updateLabs, useLabs } from '@/labs'
import { ActionBar, Button, Chip, CircleButton, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { FluxMark } from '@/components/Brand'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import {
  LibraryDialog,
  libraryFolderPath,
  metadataLanguages,
  metadataRegions,
} from '@/components/LibraryDialog'
import { Notice } from '@/components/Notice'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { PebblyScreen } from '@/screens/PebblyScreen'
import { PageHeader, TabHeader } from '@/components/Screen'
import {
  SettingsGroup,
  SettingsRow,
  SettingsScroll,
  SettingsSection,
  SettingsSectionLabel,
  SettingsSplit,
} from '@/components/Settings'
import { SwipeTabBar, useTabSwipe } from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import { getTitle, type Title } from '@/data/catalog'
import {
  familyLevelDescriptions,
  familyLevelLabels,
  familyLevels,
  familyRegionLabel,
  familyRegions,
  hashFamilyPin,
  verifyFamilyPin,
  type FamilyLevel,
} from '@/family'
import licenses from '@/data/open-source-licenses.json'
import {
  getInstalledAppInfo,
  getInstalledAppVersionLabel,
  type LibraryFolderKind,
  type LibraryRoot,
} from '@/local-library'
import type { RootStackParamList, SettingsPage } from '@/navigation'
import { clearOnlineCache, testTmdbConnection } from '@/online'
import { triggerHaptic } from '@/haptics'
import { useApp, type Preferences } from '@/state'
import { alphaColor, useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

const titles: Record<SettingsPage, string> = {
  general: 'General',
  appearance: 'Appearance',
  labs: 'Labs',
  homeLayout: 'Customize Home',
  playback: 'Playback',
  family: 'Kids & family',
  hidden: 'Hidden titles',
  folders: 'Media folders',
  metadata: 'Metadata',
  pebbly: 'Pebbly sync',
  report: 'Library report',
  scan: 'Scan library',
  device: 'Library & device',
  licenses: 'Open Source Licenses',
  about: 'About & updates',
  storage: 'Storage',
  recovery: 'Reconnect media',
  server: 'Flux Server',
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

const macOS = desktop && !tv

const posterSizes: [Preferences['posterSize'], string][] = [
  ['w342', '342 px wide'],
  ['w500', '500 px wide'],
  ['w780', '780 px wide'],
  ['original', 'Original size'],
]

function optionLabel(options: [string, string][], value: string) {
  return options.find(([option]) => option === value)?.[1] ?? value
}

export function SettingsPageScreen({
  route,
}: {
  route: { params: { page: SettingsPage; returnOnSync?: boolean } }
}) {
  const page = route.params.page
  const returnOnSync = route.params.returnOnSync
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  useEffect(() => {
    if (Platform.OS !== 'android') return
    FluxStorage.write(
      RESUME_ROUTE_KEY,
      JSON.stringify({ name: 'SettingsPage', params: { page, returnOnSync } }),
    )
  }, [page, returnOnSync])
  if (page === 'pebbly') return <PebblyScreen returnOnSync={route.params.returnOnSync} />
  if (page === 'report') return <ReportPage />
  if (page === 'folders') return <FoldersPage />
  if (page === 'licenses') return <LicensesPage />
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title={titles[page]}
        subtitle={
          page === 'family'
            ? 'Titles above the limit are hidden and blocked.'
            : undefined
        }
        onBack={() => navigation.goBack()}
      />
      <PageBody page={page} />
    </View>
  )
}

type LicenseEntry = (typeof licenses)[number]

const licenseEntries = licenses.map((entry) => ({
  entry,
  search: `${entry.name} ${entry.version} ${entry.license}`.toLowerCase(),
}))
const licenseTypeCount = new Set(licenses.map((entry) => entry.license)).size

type LicenseListTypes = {
  row: { entry: LicenseEntry; onPress: (entry: LicenseEntry) => void }
  empty: { label: string }
  attribution: Record<string, never>
}

const licenseRenderers: ListRenderers<LicenseListTypes> = {
  row: ({ item }) => (
    <View layout={{ paddingHorizontal: pageGutter, paddingBottom: 8 }}>
      <SettingsRow
        title={item.data.entry.name}
        subtitle={`${item.data.entry.version} · ${item.data.entry.license}`}
        navigation
        onPress={() => item.data.onPress(item.data.entry)}
        last
      />
    </View>
  ),
  empty: ({ item }) => <LicenseEmpty label={item.data.label} />,
  attribution: () => <LicenseAttribution />,
}

function LicenseEmpty({ label }: { label: string }) {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: pageGutter, paddingVertical: 12 }}>
      <Text fontSize={14} color={colors.muted}>
        {label}
      </Text>
    </View>
  )
}

function LicenseAttribution() {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: pageGutter, gap: 8, paddingTop: 4 }}>
      <SettingsSectionLabel>Attribution</SettingsSectionLabel>
      <SettingsGroup>
        <SettingsRow
          title="Metadata by TMDB"
          subtitle="The Movie Database"
          navigation
          onPress={() => {
            void openWebURL('https://www.themoviedb.org').catch(() => {})
          }}
          last
        />
      </SettingsGroup>
      <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </Text>
    </View>
  )
}

function createLicenseSource() {
  return new ListDataSource<LicenseListTypes>({
    isContentEqualByType: {
      row: (before, after) =>
        before.data.entry.name === after.data.entry.name &&
        before.data.entry.version === after.data.entry.version,
      empty: (before, after) => before.data.label === after.data.label,
      attribution: () => true,
    },
  })
}

function LicensesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const navigation = useNavigation<Stack>()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<LicenseEntry | null>(null)
  const [source] = useState(createLicenseSource)
  const onSelectRef = useRef<(entry: LicenseEntry) => void>(() => {})
  onSelectRef.current = setSelected
  const normalized = query.trim().toLowerCase()
  const filtered = useMemo(
    () =>
      normalized
        ? licenseEntries
            .filter((item) => item.search.includes(normalized))
            .map((item) => item.entry)
        : licenses,
    [normalized],
  )
  const items = useMemo<ListItem<LicenseListTypes>[]>(() => {
    const rows: ListItem<LicenseListTypes>[] = filtered.map((entry) => ({
      key: `${entry.name}@${entry.version}`,
      type: 'row',
      data: { entry, onPress: (target) => onSelectRef.current(target) },
    }))
    if (!rows.length) {
      rows.push({
        key: 'empty',
        type: 'empty',
        data: { label: 'No matching projects.' },
      })
    }
    rows.push({ key: 'attribution', type: 'attribution', data: {} })
    return rows
  }, [filtered])

  useEffect(() => {
    source.replaceData(items)
  }, [items, source])

  useEffect(() => () => source.release(), [source])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {!embedded || selected ? (
        <PageHeader
          title={selected ? selected.name : 'Open Source Licenses'}
          subtitle={
            selected
              ? `${selected.version} · ${selected.license}`
              : `${licenses.length} packages · ${licenseTypeCount} license types`
          }
          onBack={selected ? () => setSelected(null) : () => navigation.goBack()}
        />
      ) : null}
      {selected ? (
        <SettingsScroll>
          <SettingsGroup>
            <SettingsRow
              title="Project website"
              subtitle={selected.url.replace(/^https?:\/\//, '')}
              navigation
              onPress={() => {
                void openWebURL(selected.url).catch(() => {})
              }}
              last
            />
          </SettingsGroup>
          {selected.modifications ? <Notice message={selected.modifications} /> : null}
          {selected.notices.map((notice, index) => (
            <View
              key={`${notice.file}-${index}`}
              layout={{ gap: 8, padding: 14 }}
              style={{ background: colors.surface, cornerRadius: 14 }}
            >
              <Text weight="bold" fontSize={13} color={colors.muted}>
                {notice.file}
              </Text>
              <Text weight="regular" fontSize={13} lineHeight={20} color={colors.ink}>
                {notice.text}
              </Text>
            </View>
          ))}
        </SettingsScroll>
      ) : (
        <View layout={{ flex: 1 }}>
          <View layout={{ paddingHorizontal: pageGutter, paddingBottom: 8, gap: 8 }}>
            <FormInput
              kind="search"
              defaultValue=""
              placeholder={`Search ${licenses.length} packages or licenses`}
              onTextChanged={(change) => setQuery(change.text)}
              layout={{ height: desktop ? 36 : 48, paddingHorizontal: 16 }}
              style={{ background: colors.surface, cornerRadius: 12 }}
            />
            <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted}>
              {normalized
                ? `${filtered.length} matching packages`
                : 'Search by package or license type.'}
            </Text>
          </View>
          <List
            layout={{ flex: 1 }}
            estimatedItemSize={74}
            dataSource={source}
            renderers={licenseRenderers}
            contentPadding={{ top: 0, bottom: insets.bottom + keyboardInset + 28 }}
            showsVerticalScrollIndicator={desktop}
          />
        </View>
      )}
    </View>
  )
}

function FoldersPage({ embedded = false }: { embedded?: boolean } = {}) {
  const colors = useColors()
  const navigation = useNavigation<Stack>()
  const { libraryRoots, localTitles, addLibraryFolder, removeLibraryFolder, setLibraryFolderKind } =
    useApp()
  const [openFolder, setOpenFolder] = useState<string | null>(null)
  const [showFiles, setShowFiles] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [pickKindSheet, setPickKindSheet] = useState(false)
  const [editKindSheet, setEditKindSheet] = useState(false)
  const split = useContext(SettingsSplit) > 0
  const openSettings = useOpenSettings()
  const folders = useMemo(() => {
    const grouped = new Map<string, LibraryRoot[]>()
    for (const root of libraryRoots) {
      const key = root.settings?.mergeFolders && root.libraryId ? root.libraryId : root.uri
      const group = grouped.get(key) ?? []
      group.push(root)
      grouped.set(key, group)
    }
    return [...grouped.values()].map((roots) => ({
      ...roots[0]!, roots, files: roots.flatMap((root) => root.files),
    }))
  }, [libraryRoots])
  const folder = folders.find((entry) => entry.uri === openFolder)
  const folderKind: LibraryFolderKind = folder?.kind === 'tv' ? 'tv' : 'movies'
  const folderTitles = folder
    ? localTitles.filter((title) => folder.roots.some((root) => title.localFolder?.rootUri === root.uri))
    : []
  const add = async (kind: LibraryFolderKind) => {
    setPickKindSheet(false)
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (await addLibraryFolder(kind)) setMessage('Folder scanned and added.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
    } finally {
      setBusy(false)
    }
  }
  const addLabel = macOS ? 'New library' : busy ? 'Opening folder picker…' : 'Add media folder'
  const folderDetails = folder ? (
    <SettingsGroup>
      <SettingsRow
        title={macOS ? 'Edit library' : 'Folder type'}
        subtitle={folder.roots.length > 1 ? `${folder.roots.length} folders` : macOS ? libraryFolderPath(folder.uri) : undefined}
        value={folderKind === 'tv' ? 'TV shows' : 'Movies'}
        navigation
        menu={!macOS}
        onPress={() => setEditKindSheet(true)}
      />
      <SettingsRow
        title="All files"
        subtitle={`${folder.files.length} videos in this folder`}
        navigation
        onPress={() => setShowFiles(true)}
        last
      />
    </SettingsGroup>
  ) : null
  const folderRows = (
    <SettingsGroup>
      {folders.map((root, index) => {
        const rootKind = root.kind === 'tv' ? 'TV shows' : 'Movies'
        const rootTitles = localTitles.filter(
          (title) => root.roots.some((entry) => title.localFolder?.rootUri === entry.uri),
        )
        return (
          <SettingsRow
            key={root.uri}
            icon={split ? folderIcon : undefined}
            title={root.name}
            subtitle={`${root.roots.length > 1 ? `${root.roots.length} folders · ` : macOS && root.libraryId ? `${libraryFolderPath(root.uri)} · ` : ''}${rootKind} · ${rootTitles.length} ${rootTitles.length === 1 ? 'title' : 'titles'} · ${root.files.length} ${root.files.length === 1 ? 'file' : 'files'}`}
            navigation
            onPress={() => {
              setShowFiles(false)
              setOpenFolder(root.uri)
            }}
            last={index === folders.length - 1}
          />
        )
      })}
    </SettingsGroup>
  )
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {!embedded || folder ? (
        <PageHeader
          title={folder ? folder.name : 'Media folders'}
          subtitle={
            folder
              ? `${folderKind === 'tv' ? 'TV shows' : 'Movies'} · ${folderTitles.length} ${folderTitles.length === 1 ? 'title' : 'titles'} · ${folder.files.length} ${folder.files.length === 1 ? 'file' : 'files'}`
              : 'Videos stay in their original folders.'
          }
          onBack={
            folder
              ? () => {
                  if (showFiles) setShowFiles(false)
                  else setOpenFolder(null)
                }
              : () => navigation.goBack()
          }
        />
      ) : null}
      <SettingsScroll top={4}>
        {!folder ? (
          <>
            {desktop ? (
              <SettingsSection
                title="Libraries"
                action={
                  <Button
                    label={addLabel}
                    icon={plusIcon}
                    size="compact"
                    variant="tonal"
                    disabled={busy}
                    onPress={() => setPickKindSheet(true)}
                  />
                }
              >
                {folderRows}
              </SettingsSection>
            ) : (
              <>
                <PrimaryButton
                  label={addLabel}
                  disabled={busy}
                  onPress={() => setPickKindSheet(true)}
                />
                {folderRows}
              </>
            )}
            {!libraryRoots.length ? (
              <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
                Add a media folder and Flux will bring your movies and shows together here.
              </Text>
            ) : null}
            {split ? (
              <SettingsSection title="Maintenance">
                <SettingsGroup>
                  <SettingsRow
                    title="Scan library"
                    icon={refreshIcon}
                    navigation
                    onPress={() => openSettings('scan')}
                  />
                  <SettingsRow
                    title="Storage"
                    icon={hardDriveIcon}
                    navigation
                    onPress={() => openSettings('storage')}
                  />
                  <SettingsRow
                    title="Reconnect media"
                    icon={folderIcon}
                    navigation
                    onPress={() => openSettings('recovery')}
                    last
                  />
                </SettingsGroup>
              </SettingsSection>
            ) : null}
          </>
        ) : (
          <>
            {desktop && !showFiles ? (
              <SettingsSection
                title="Library"
                action={
                  <View layout={{ flexDirection: 'row', gap: 8 }}>
                    <Button
                      label={addLabel}
                      icon={plusIcon}
                      size="compact"
                      variant="tonal"
                      disabled={busy}
                      onPress={() => setPickKindSheet(true)}
                    />
                    <Button
                      label="Remove"
                      size="compact"
                      variant="tonal"
                      disabled={busy}
                      onPress={() => setConfirmRemove(true)}
                    />
                  </View>
                }
              >
                {folderDetails}
              </SettingsSection>
            ) : !showFiles ? (
              folderDetails
            ) : null}
            <SettingsGroup>
              {showFiles
                ? folder.files.map((file, index) => (
                    <SettingsRow
                      key={file.uri}
                      title={file.name}
                      value={formatSize(file.size || 0)}
                      last={index === folder.files.length - 1}
                    />
                  ))
                : folderTitles.map((entry, index) => (
                    <SettingsRow
                      key={entry.id}
                      title={entry.name}
                      subtitle={
                        entry.kind === 'series'
                          ? `${entry.seasons?.length ?? 1} ${(entry.seasons?.length ?? 1) === 1 ? 'season' : 'seasons'} · ${entry.tmdbId ? 'Identified' : 'Needs match'}`
                          : entry.tmdbId
                            ? 'Identified'
                            : 'Needs match'
                      }
                      navigation
                      onPress={() => navigation.navigate('Title', { id: entry.id })}
                      last={index === folderTitles.length - 1}
                    >
                      {desktop ? (
                        <Button
                          label={entry.tmdbId ? 'Edit' : 'Identify'}
                          size="compact"
                          variant="tonal"
                          onPress={() => navigation.push('IdentifyTitle', { id: entry.id })}
                        />
                      ) : (
                        <Chip
                          label={entry.tmdbId ? 'Edit' : 'Identify'}
                          onPress={() => navigation.push('IdentifyTitle', { id: entry.id })}
                        />
                      )}
                    </SettingsRow>
                  ))}
            </SettingsGroup>
            {!folder.files.length ? (
              <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
                No videos in this folder yet.
              </Text>
            ) : null}
            {!desktop && !showFiles ? (
              <>
                <PrimaryButton
                  label={addLabel}
                  disabled={busy}
                  onPress={() => setPickKindSheet(true)}
                />
                <SecondaryButton
                  label="Remove from the library"
                  disabled={busy}
                  onPress={() => setConfirmRemove(true)}
                />
              </>
            ) : null}
          </>
        )}
        {message ? <Notice message={message} /> : null}
      </SettingsScroll>
      {macOS ? (
        pickKindSheet || (editKindSheet && folder) ? (
          <LibraryDialog
            editing={editKindSheet ? folder : undefined}
            onClose={() => {
              setPickKindSheet(false)
              setEditKindSheet(false)
            }}
          />
        ) : null
      ) : (
        <>
          <BottomSheet
            menu
            open={pickKindSheet}
            title="Add media folder"
            onClose={() => setPickKindSheet(false)}
          >
            <View layout={tv ? undefined : { paddingHorizontal: 8, paddingBottom: 12, gap: 6 }}>
              {tv ? null : (
                <Text
                  weight="regular"
                  fontSize={13}
                  lineHeight={19}
                  color={colors.muted}
                  layout={{ paddingHorizontal: 6, paddingBottom: 4 }}
                >
                  Choose what kind of videos are in this folder before picking it.
                </Text>
              )}
              <SheetRow label="Movies" onPress={() => void add('movies')} />
              <SheetRow label="TV shows" onPress={() => void add('tv')} />
            </View>
          </BottomSheet>
          <BottomSheet menu open={editKindSheet} title="Folder type" onClose={() => setEditKindSheet(false)}>
            <View layout={tv ? undefined : { paddingHorizontal: 8, paddingBottom: 12, gap: 6 }}>
              <SheetRow
                label="Movies"
                role="radio"
                active={folderKind === 'movies'}
                onPress={() => {
                  if (openFolder) setLibraryFolderKind(openFolder, 'movies')
                  setEditKindSheet(false)
                }}
              />
              <SheetRow
                label="TV shows"
                role="radio"
                active={folderKind === 'tv'}
                onPress={() => {
                  if (openFolder) setLibraryFolderKind(openFolder, 'tv')
                  setEditKindSheet(false)
                }}
              />
            </View>
          </BottomSheet>
        </>
      )}
      <BottomSheet
        open={confirmRemove}
        title={folder && folder.roots.length > 1 ? "Remove library?" : "Remove folder?"}
        onClose={() => setConfirmRemove(false)}
      >
        <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 12 }}>
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
            Your original videos will stay untouched.
          </Text>
          <ActionBar>
            <PrimaryButton
              label="Remove"
              onPress={() => {
                for (const root of folder?.roots ?? []) removeLibraryFolder(root.uri)
                setConfirmRemove(false)
                setOpenFolder(null)
              }}
            />
            <SecondaryButton label="Cancel" onPress={() => setConfirmRemove(false)} />
          </ActionBar>
        </View>
      </BottomSheet>
    </View>
  )
}

export function SettingsDetail({ page }: { page: SettingsPage }) {
  const colors = useColors()
  const [nested, setNested] = useState<{ title: string; onBack: () => void } | null>(null)
  const openSettings = useOpenSettings()
  // Customize Home is part of General here, so it has nothing to go back to.
  const parent = page === 'homeLayout' ? undefined : settingsParents[page]
  const back = nested?.onBack ?? (parent ? () => openSettings(parent) : undefined)
  useRemoteKeys(
    back
      ? (key) => {
          if (key !== 'back') return false
          back()
          return true
        }
      : null,
  )
  const pageTitle = titles[page === 'homeLayout' ? 'general' : page]
  const header = useMemo(
    () => ({
      overlay: false,
      title: '',
      setOverlay: () => {},
      setTitle: () => {},
      setPaneHeader: setNested,
    }),
    [],
  )
  return (
    <View layout={{ flex: 1, flexDirection: 'row' }}>
      {desktop ? (
        <View
          isUserInteractionEnabled={false}
          layout={{ width: 1 }}
          style={{ background: alphaColor(colors.ink, 0.08) }}
        />
      ) : null}
      <View layout={{ flex: 1 }}>
        {desktop ? (
          <View
            layout={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              height: 56,
              paddingHorizontal: 32,
            }}
          >
            {back ? (
              <Pressable
                onPress={back}
                enforceMinSize={false}
                layout={{ width: 28, height: 28, marginLeft: -8, alignItems: 'center', justifyContent: 'center' }}
                style={{ cornerRadius: 8 }}
              >
                <Icon source={chevronLeftIcon} size={17} color={colors.ink} />
              </Pressable>
            ) : null}
            {page === 'about' ? (
              <View layout={{ marginRight: 4 }}>
                <FluxMark size={24} />
              </View>
            ) : null}
            <Text weight="bold" fontSize={18} lineHeight={24} color={colors.ink} numberOfLines={1}>
              {nested?.title ?? (page === 'about' ? 'Flux' : pageTitle)}
            </Text>
            {page === 'about' ? (
              <Text weight="medium" fontSize={13} color={colors.muted}>
                {getInstalledAppVersionLabel()}
              </Text>
            ) : null}
          </View>
        ) : (
          <TabHeader title={pageTitle} onBack={back} />
        )}
        {desktop ? (
          <DesktopHeaderContext.Provider value={header}>
            <PageBody key={page} page={page} />
          </DesktopHeaderContext.Provider>
        ) : (
          <PageBody key={page} page={page} />
        )}
      </View>
    </View>
  )
}

function PageBody({ page }: { page: SettingsPage }) {
  const colors = useColors()
  const split = useContext(SettingsSplit) > 0
  const {
    preferences,
    setPreference,
    hidden,
    hiddenSnapshots,
    toggleHidden,
    libraryTitles,
    isFamilyAllowed,
    familyRatingsLoading,
  } = useApp()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [familySheet, setFamilySheet] = useState<'level' | 'region' | null>(null)
  const [pinRequest, setPinRequest] = useState<{
    mode: 'set' | 'verify' | 'change' | 'remove'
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
  const [metadataPicker, setMetadataPicker] = useState<'language' | 'region' | 'posterSize' | null>(
    null,
  )
  const applyFamilyChange = (change: {
    familyLevel?: FamilyLevel
    familyBlockUnrated?: boolean
    familyRegion?: string
    familyPin?: string
  }) => {
    if (change.familyLevel !== undefined) setPreference('familyLevel', change.familyLevel)
    if (change.familyBlockUnrated !== undefined)
      setPreference('familyBlockUnrated', change.familyBlockUnrated)
    if (change.familyRegion !== undefined) setPreference('familyRegion', change.familyRegion)
    if (change.familyPin !== undefined) setPreference('familyPin', change.familyPin)
  }
  const openPinSheet = (
    mode: 'set' | 'verify' | 'change' | 'remove',
    change: {
      familyLevel?: FamilyLevel
      familyBlockUnrated?: boolean
      familyRegion?: string
      familyPin?: string
    } = {},
  ) => {
    setPin('')
    setPinConfirm('')
    setPinError('')
    setPinRequest({ mode, change })
  }
  const requestFamilyChange = (change: {
    familyLevel?: FamilyLevel
    familyBlockUnrated?: boolean
    familyRegion?: string
  }) => {
    if (preferences.familyPin) {
      openPinSheet('verify', change)
    } else {
      applyFamilyChange(change)
    }
  }
  if (page === 'general') return <GeneralSettings />
  if (page === 'pebbly') return <PebblyScreen embedded />
  if (page === 'report') return <ReportPage embedded />
  if (page === 'folders') return <FoldersPage embedded />
  if (page === 'licenses') return <LicensesPage embedded />
  if (page === 'storage') return <StorageScreen embedded />
  if (page === 'recovery') return <LibraryRecoveryScreen embedded />
  if (page === 'server') return <ServerConnectScreen embedded />
  if (page === 'labs') return <LabsSettings />
  if (page === 'appearance')
    return split ? (
      <GeneralSettings />
    ) : (
      <SettingsScroll>
        <AppearancePicker />
      </SettingsScroll>
    )
  if (page === 'homeLayout') return split ? <GeneralSettings /> : <HomeLayoutSettings />
  if (page === 'playback') return <PlaybackSettings />

  if (page === 'family') {
    const allowedCount =
      preferences.familyLevel === 'off'
        ? libraryTitles.length
        : libraryTitles.filter(isFamilyAllowed).length
    const pinActive = Boolean(preferences.familyPin)
    return (
      <View layout={{ flex: 1 }}>
        <SettingsScroll>
          <SettingsSection title="Maturity limit">
          <SettingsGroup>
            <SettingsRow
              title="Kids & family mode"
              value={familyLevelLabels[preferences.familyLevel]}
              navigation
              menu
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
              menu
              onPress={() => setFamilySheet('region')}
              last
            />
          </SettingsGroup>
          <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
            {preferences.familyLevel === 'off'
              ? familyLevelDescriptions.off
              : familyRatingsLoading
                ? 'Checking age ratings for your library…'
                : `${familyLevelDescriptions[preferences.familyLevel]} ${allowedCount} of ${libraryTitles.length} library ${libraryTitles.length === 1 ? 'title' : 'titles'} allowed.`}
          </Text>
          </SettingsSection>
          <SettingsSection title="PIN lock">
          <SettingsGroup>
            {pinActive ? (
              <>
                <SettingsRow
                  title="Change PIN"
                  navigation
                  onPress={() => openPinSheet('change')}
                />
                <SettingsRow
                  title="Remove PIN"
                  navigation
                  onPress={() => openPinSheet('remove')}
                  last
                />
              </>
            ) : (
              <SettingsRow
                title="Set family PIN"
                value="Off"
                navigation
                onPress={() => openPinSheet('set')}
                last
              />
            )}
          </SettingsGroup>
          </SettingsSection>
        </SettingsScroll>
        <BottomSheet
          menu
          open={familySheet !== null}
          title={familySheet === 'region' ? 'Rating system' : 'Kids & family mode'}
          scrollable={familySheet === 'region'}
          onClose={() => setFamilySheet(null)}
        >
          {familySheet === 'region' ? (
            <View layout={desktop ? { gap: metrics.groupGap } : { paddingBottom: 8 }}>
              {familyRegions.map(([code, label]) => (
                <SheetRow
                  key={code}
                  label={label}
                  role="radio"
                  active={preferences.familyRegion === code}
                  onPress={() => {
                    setFamilySheet(null)
                    if (code !== preferences.familyRegion)
                      requestFamilyChange({ familyRegion: code })
                  }}
                />
              ))}
            </View>
          ) : (
            <View layout={desktop ? { gap: metrics.groupGap } : { paddingBottom: 8 }}>
              {familyLevels.map((level) => (
                <SheetRow
                  key={level}
                  label={familyLevelLabels[level]}
                  role="radio"
                  active={preferences.familyLevel === level}
                  onPress={() => {
                    setFamilySheet(null)
                    if (level !== preferences.familyLevel)
                      requestFamilyChange({ familyLevel: level })
                  }}
                />
              ))}
            </View>
          )}
        </BottomSheet>
        <BottomSheet
          form
          open={pinRequest !== null}
          title={
            pinRequest?.mode === 'set'
              ? 'Set a family PIN'
              : pinRequest?.mode === 'change'
                ? 'Verify current PIN'
                : pinRequest?.mode === 'remove'
                  ? 'Remove family PIN'
                  : 'Enter family PIN'
          }
          onClose={() => setPinRequest(null)}
        >
          <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 12 }}>
            <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
              {pinRequest?.mode === 'set'
                ? 'Require a PIN before changing Kids & family settings.'
                : pinRequest?.mode === 'remove'
                  ? 'Enter your current PIN to turn off the lock.'
                  : pinRequest?.mode === 'change'
                    ? 'Enter your current PIN before setting a new one.'
                    : 'Confirm this change.'}
            </Text>
            <FormInput
              kind="pin"
              key={`${pinRequest?.mode ?? 'pin'}-pin`}
              defaultValue=""
              placeholder="4–6 digit PIN"
              onTextChanged={(change) => setPin(change.text)}
              layout={{ height: fieldHeight, paddingHorizontal: 16 }}
              style={{ background: desktop ? colors.elevated : colors.surface, cornerRadius: 14 }}
            />
            {pinRequest?.mode === 'set' ? (
              <FormInput
                kind="pin"
                key="pin-confirm"
                defaultValue=""
                placeholder="Confirm PIN"
                onTextChanged={(change) => setPinConfirm(change.text)}
                layout={{ height: fieldHeight, paddingHorizontal: 16 }}
                style={{ background: desktop ? colors.elevated : colors.surface, cornerRadius: 14 }}
              />
            ) : null}
            {pinError ? (
              <Text weight="medium" fontSize={13} color={colors.danger}>
                {pinError}
              </Text>
            ) : null}
            {pinRequest?.mode && pinRequest.mode !== 'set' ? (
              <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                Forgot your PIN? Resetting requires clearing Flux’s app data, which removes your
                library, watchlist, and settings.
              </Text>
            ) : null}
            <ActionBar>
              <PrimaryButton
                label={
                  pinRequest?.mode === 'set'
                    ? 'Save PIN'
                    : pinRequest?.mode === 'remove'
                      ? 'Remove PIN'
                      : 'Confirm'
                }
                onPress={() => {
                  if (!pinRequest) return
                  if (!/^\d{4,6}$/.test(pin)) {
                    triggerHaptic('error')
                    setPinError('Enter a 4–6 digit PIN.')
                    return
                  }
                  if (pinRequest.mode === 'set') {
                    if (pin !== pinConfirm) {
                      triggerHaptic('error')
                      setPinError('The PINs do not match.')
                      return
                    }
                    triggerHaptic('success')
                    applyFamilyChange({ ...pinRequest.change, familyPin: hashFamilyPin(pin) })
                    setPinRequest(null)
                    return
                  }
                  if (!verifyFamilyPin(pin, preferences.familyPin)) {
                    triggerHaptic('error')
                    setPinError('That PIN is incorrect.')
                    return
                  }
                  triggerHaptic('success')
                  if (pinRequest.mode === 'change') {
                    openPinSheet('set')
                    return
                  }
                  if (pinRequest.mode === 'remove') {
                    applyFamilyChange({ familyPin: '' })
                  } else {
                    applyFamilyChange(pinRequest.change)
                  }
                  setPinRequest(null)
                }}
              />
            </ActionBar>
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
        kind: title?.kind ?? snapshot?.kind ?? ('movie' as const),
        posterPath: title?.posterPath ?? snapshot?.posterPath ?? '',
      }
    })
    const hiddenRows = (
      <SettingsGroup>
        {items.map((title) => (
          <View
            key={title.id}
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
            style={split ? { background: colors.surface, cornerRadius: metrics.rowRadius } : undefined}
          >
            <Poster title={title} width={46} height={69} radius={8} />
            <View layout={{ flex: 1, gap: 2 }}>
              <Text weight="bold" fontSize={14} color={colors.ink}>
                {title.name}
              </Text>
              <Text
                weight="regular"
                fontSize={12}
                color={colors.muted}
              >{`${title.year} · ${title.kind === 'series' ? 'TV' : 'Movie'}`}</Text>
            </View>
            <Chip label="Restore" outlined={!split} onPress={() => toggleHidden(title.id)} />
          </View>
        ))}
      </SettingsGroup>
    )
    return (
      <SettingsScroll grow>
        {hidden.length ? (
          <>
            {desktop ? (
              <SettingsSection
                title={`${hidden.length} ${hidden.length === 1 ? 'title' : 'titles'}`}
                action={
                  <Button
                    label="Restore all"
                    size="compact"
                    variant="tonal"
                    onPress={() => hidden.forEach(toggleHidden)}
                  />
                }
              >
                {hiddenRows}
              </SettingsSection>
            ) : (
              <>
                {hiddenRows}
                <SecondaryButton
                  label={`Restore all ${hidden.length === 1 ? 'title' : 'titles'}`}
                  onPress={() => hidden.forEach(toggleHidden)}
                />
              </>
            )}
          </>
        ) : (
          <EmptyState
            title="No hidden titles"
            message="To hide a title, choose “Hide this title” from its menu."
          />
        )}
      </SettingsScroll>
    )
  }

  if (page === 'metadata') {
    const pickerOptions =
      metadataPicker === 'language'
        ? metadataLanguages
        : metadataPicker === 'region'
          ? metadataRegions
          : posterSizes
    const pickerValue =
      metadataPicker === 'language'
        ? preferences.metadataLanguage
        : metadataPicker === 'region'
          ? preferences.metadataRegion
          : preferences.posterSize
    const pickerTitle =
      metadataPicker === 'language'
        ? 'Metadata language'
        : metadataPicker === 'region'
          ? 'Region'
          : 'Poster image size'
    return (
      <View layout={{ flex: 1 }}>
        <SettingsScroll>
            <SettingsSection title="Language and artwork">
              <SettingsGroup>
                <SettingsRow
                  title="Metadata language"
                  value={optionLabel(metadataLanguages, preferences.metadataLanguage)}
                  navigation
                  menu
                  onPress={() => setMetadataPicker('language')}
                />
                <SettingsRow
                  title="Region"
                  value={optionLabel(metadataRegions, preferences.metadataRegion)}
                  navigation
                  menu
                  onPress={() => setMetadataPicker('region')}
                />
                <SettingsRow
                  title="Poster image size"
                  value={optionLabel(posterSizes as [string, string][], preferences.posterSize)}
                  navigation
                  menu
                  onPress={() => setMetadataPicker('posterSize')}
                  last
                />
              </SettingsGroup>
            </SettingsSection>
            <SettingsSection title="TMDB">
              <SettingsGroup>
                <SettingsRow
                  title="Refresh metadata & artwork"
                  subtitle="Apply language, region and poster size to saved titles"
                  onPress={() => {
                    clearOnlineCache()
                    setMessage(
                      'Metadata cache cleared. Details will reload next time you open each title.',
                    )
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
                  onPress={
                    busy
                      ? undefined
                      : () => {
                          setBusy(true)
                          setMessage('')
                          void testTmdbConnection()
                            .then(() => setMessage('Connected to TMDB.'))
                            .catch(() => setMessage('Could not reach TMDB.'))
                            .finally(() => setBusy(false))
                        }
                  }
                  last
                />
              </SettingsGroup>
            </SettingsSection>
          {message ? <Notice message={message} /> : null}
        </SettingsScroll>
        <BottomSheet
          menu
          open={metadataPicker !== null}
          title={pickerTitle}
          scrollable={pickerOptions.length > 5}
          onClose={() => setMetadataPicker(null)}
        >
          <View layout={desktop ? { gap: metrics.groupGap } : { paddingBottom: 8 }}>
            {pickerOptions.map(([value, label]) => (
              <SheetRow
                key={value}
                label={label}
                role="radio"
                active={pickerValue === value}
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

  if (page === 'scan') return <ScanPage />

  const appInfo = getInstalledAppInfo()
  const versionLabel = getInstalledAppVersionLabel()
  const platformLabel = tv
    ? 'Android TV'
    : desktop
      ? 'macOS'
      : Platform.OS === 'android'
        ? 'Android'
        : Platform.OS === 'ios'
          ? 'iOS'
          : 'Native'
  const details = (
    <SettingsSection title="App details">
      <SettingsGroup>
        {appInfo.version ? <SettingsRow title="Version" value={appInfo.version} /> : null}
        {appInfo.build > 0 ? <SettingsRow title="Build" value={String(appInfo.build)} /> : null}
        <SettingsRow title="Platform" value={platformLabel} />
        <SettingsRow title="NitroUI" value="0.3.0" />
        <SettingsRow title="React" value={reactVersion} />
        <SettingsRow title="Renderer" value="native" last />
      </SettingsGroup>
    </SettingsSection>
  )
  return (
    <SettingsScroll>
      {/* Desktop names the app in the pane header. */}
      {desktop ? null : (
        <>
          <View layout={{ alignItems: 'center', gap: 6, paddingVertical: 18 }}>
            <FluxMark size={54} />
            <Text weight="black" fontSize={34} color={colors.ink}>
              Flux
            </Text>
            {versionLabel ? (
              <Text weight="medium" fontSize={13} color={colors.muted}>
                {versionLabel}
              </Text>
            ) : null}
          </View>
          <Text weight="regular" fontSize={14} lineHeight={22} color={colors.muted} textAlign="center">
            Your library, watchlist and progress live on this device, and your server stays yours.
          </Text>
        </>
      )}
      {split ? (
        <SettingsSection title="Updates">
          <AppUpdateSection showSectionLabel={false} />
        </SettingsSection>
      ) : null}
      {details}
      <Notice message="Metadata and artwork come from TMDB. This app is not endorsed or certified by TMDB." />
    </SettingsScroll>
  )
}

/** Beside the sidebar only: phones show these on the main settings screen. */
function GeneralSettings() {
  const { preferences, setPreference } = useApp()
  const { enabled: labFlags, people } = useLabs()
  const [sourceOpen, setSourceOpen] = useState(false)
  return (
    <View layout={{ flex: 1 }}>
      <SettingsScroll>
            <AppearancePicker />
            <SettingsSection title="Library">
              <SettingsGroup>
                {preferences.connected ? (
                  <SettingsRow
                    title="Library source"
                    value={sourceLabels[preferences.source]}
                    navigation
                    menu
                    onPress={() => setSourceOpen(true)}
                  />
                ) : null}
                <SettingsRow title={labNames.spoilers} last>
                  <Toggle
                    value={labFlags.spoilers === true}
                    onValueChange={(value) =>
                      updateLabs({ enabled: { ...labFlags, spoilers: value } })
                    }
                  />
                </SettingsRow>
              </SettingsGroup>
            </SettingsSection>
            {people.length ? (
              <SettingsSection title="Following">
                <SettingsGroup>
                  {people.map((person) => (
                    <SettingsRow key={person.id} title={person.name}>
                      <Chip
                        label="Unfollow"
                        outlined={false}
                        onPress={() =>
                          updateLabs({ people: people.filter((entry) => entry.id !== person.id) })
                        }
                      />
                    </SettingsRow>
                  ))}
                </SettingsGroup>
              </SettingsSection>
            ) : null}
            {desktop ? null : (
              <SettingsSection title="Haptic feedback">
                <HapticsSettings />
              </SettingsSection>
            )}
          <HomeSections />
      </SettingsScroll>
      <BottomSheet menu open={sourceOpen} title="Library source" onClose={() => setSourceOpen(false)}>
        {(['all', 'device', 'server'] as const).map((source) => (
          <SheetRow
            key={source}
            label={sourceLabels[source]}
            role="radio"
            active={preferences.source === source}
            onPress={() => {
              setPreference('source', source)
              setSourceOpen(false)
            }}
          />
        ))}
      </BottomSheet>
    </View>
  )
}

function PlaybackSettings() {
  const { preferences, setPreference } = useApp()
  const { enabled: labFlags } = useLabs()
  const split = useContext(SettingsSplit) > 0
  const [picker, setPicker] = useState<
    'seek' | 'skips' | 'audioLanguage' | 'subtitleLanguage' | null
  >(null)
  const skipOptions = { off: 'Off', button: 'Smart skip', automatic: 'Skip automatically' } as const
  const languageLabel =
    picker === 'audioLanguage' ? 'Preferred audio language' : 'Preferred subtitle language'
  const languages = [
    'File default',
    'English',
    'Spanish',
    'French',
    'German',
    'Italian',
    'Portuguese',
    'Hindi',
    'Bengali',
    'Japanese',
    'Korean',
    'Chinese',
    'Arabic',
    'Russian',
  ]

  return (
    <View layout={{ flex: 1 }}>
      <SettingsScroll>
        <SettingsSection title="Seeking">
        <SettingsGroup>
          <SettingsRow
            title="Skip forward & backward"
            menu
            value={`${preferences.seekSeconds} seconds`}
            onPress={() => setPicker('seek')}
          />
          <SettingsRow
            title="Intro, recap and credits"
            navigation
            menu
            value={skipOptions[preferences.skipMarkers]}
            onPress={() => setPicker('skips')}
            last
          />
        </SettingsGroup>
        </SettingsSection>
        <SettingsSection title="Audio and subtitles">
        <SettingsGroup>
          <SettingsRow
            title="Preferred audio language"
            navigation
            menu
            value={preferences.audioLanguage}
            onPress={() => setPicker('audioLanguage')}
          />
          <SettingsRow title="Automatic subtitles">
            <Toggle
              value={preferences.autoSubtitles}
              onValueChange={(value) => setPreference('autoSubtitles', value)}
            />
          </SettingsRow>
          <SettingsRow
            title="Preferred subtitle language"
            navigation
            menu
            value={preferences.subtitleLanguage}
            onPress={() => setPicker('subtitleLanguage')}
            last
          />
        </SettingsGroup>
        </SettingsSection>
        <SettingsSection title="Playback behavior">
        <SettingsGroup>
          <SettingsRow title="Background play">
            <Toggle
              value={preferences.backgroundPlay}
              onValueChange={(value) => setPreference('backgroundPlay', value)}
            />
          </SettingsRow>
          <SettingsRow title="Play next episode" last={!split}>
            <Toggle
              value={preferences.autoNext}
              onValueChange={(value) => setPreference('autoNext', value)}
            />
          </SettingsRow>
          {split ? (
            <SettingsRow title={labNames.handoff} last>
              <Toggle
            value={labFlags.handoff === true}
                onValueChange={(value) =>
                  updateLabs({ enabled: { ...labFlags, handoff: value } })
                }
              />
            </SettingsRow>
          ) : null}
        </SettingsGroup>
        </SettingsSection>
      </SettingsScroll>
      <BottomSheet
        menu
        open={picker !== null}
        title={
          picker === 'seek'
            ? 'Seek duration'
            : picker === 'skips'
              ? 'Intro, recap and credits'
              : languageLabel
        }
        scrollable={
          picker === 'audioLanguage' || picker === 'subtitleLanguage' || picker === 'seek'
        }
        onClose={() => setPicker(null)}
      >
        {picker === 'seek' ? (
          [5, 10, 15, 20, 30, 60].map((seconds) => (
            <SheetRow
              key={seconds}
              label={`${seconds} seconds`}
              role="radio"
              active={preferences.seekSeconds === seconds}
              onPress={() => {
                setPreference('seekSeconds', seconds)
                setPicker(null)
              }}
            />
          ))
        ) : picker === 'skips' ? (
          (Object.keys(skipOptions) as (keyof typeof skipOptions)[]).map((option) => (
            <SheetRow
              key={option}
              label={skipOptions[option]}
              role="radio"
              active={preferences.skipMarkers === option}
              onPress={() => {
                setPreference('skipMarkers', option)
                setPicker(null)
              }}
            />
          ))
        ) : picker ? (
          <View layout={desktop ? { gap: metrics.groupGap } : { paddingBottom: 8 }}>
            {languages.map((language) => (
              <SheetRow
                key={language}
                label={language}
                role="radio"
                active={preferences[picker] === language}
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

const REPORT_FILTERS = ['all', 'review', 'files'] as const

function ReportPage({ embedded = false }: { embedded?: boolean } = {}) {
  const colors = useColors()
  const openSettings = useOpenSettings()
  const navigation = useNavigation<Stack>()
  const { addLibraryFolder, libraryRoots, localTitles, isHidden, toggleHidden } = useApp()
  const [filter, setFilter] = useState<'all' | 'review' | 'files'>('all')
  const [adding, setAdding] = useState(false)
  const [pickKindSheet, setPickKindSheet] = useState(false)
  const [message, setMessage] = useState('')
  const [action, setAction] = useState<Title | null>(null)
  const { gestures: tabSwipeGestures, contentRef: tabContentRef } = useTabSwipe({
    tabs: REPORT_FILTERS,
    value: filter,
    onChange: (next) => {
      triggerHaptic('selection')
      setFilter(next)
    },
    enabled: !pickKindSheet && !action,
  })
  const visible = localTitles.filter((title) => !isHidden(title.id))
  const titles = filter === 'review' ? visible.filter((title) => !title.tmdbId) : visible
  const files = libraryRoots.flatMap((folder) =>
    folder.files.map((file) => ({ ...file, folder: folder.name })),
  )
  const add = async (kind: LibraryFolderKind) => {
    setPickKindSheet(false)
    setAdding(true)
    setMessage('')
    try {
      await addLibraryFolder(kind)
    } catch {
      setMessage('Could not add this media folder.')
    } finally {
      setAdding(false)
    }
  }
  const actions = (
    <View layout={{ flexDirection: 'row', gap: desktop ? 8 : 10 }}>
      <Button
        label="Reconnect media"
        size={desktop ? 'compact' : 'regular'}
        variant="tonal"
        onPress={() => openSettings('recovery')}
      />
      <Button
        label={macOS ? 'New library' : adding ? 'Adding…' : 'Add folder'}
        icon={desktop ? plusIcon : undefined}
        size={desktop ? 'compact' : 'regular'}
        variant={desktop ? 'tonal' : 'primary'}
        disabled={adding}
        onPress={() => setPickKindSheet(true)}
      />
    </View>
  )
  const filterBar = (
    <SwipeTabBar
      value={filter}
      onChange={setFilter}
      options={[
        { value: 'all', label: `All titles (${visible.length})` },
        { value: 'review', label: 'Review' },
        { value: 'files', label: 'Files' },
      ]}
    />
  )
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {!embedded ? (
        <PageHeader
          title="Library report"
          onBack={() => navigation.goBack()}
          right={
            <Chip
              label={adding ? 'Adding…' : '+ Add'}
              selected
              onPress={() => {
                if (!adding) setPickKindSheet(true)
              }}
            />
          }
        />
      ) : null}
      <View layout={{ flex: 1 }} gestureRecognizers={tabSwipeGestures}>
        <SettingsScroll>
          {embedded && desktop ? (
            <View
              layout={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              {filterBar}
              {actions}
            </View>
          ) : embedded ? (
            actions
          ) : (
            <>
              <Text fontSize={13} color={colors.muted}>
                Manage videos and title matches.
              </Text>
              <PrimaryButton
                label="Reconnect media"
                onPress={() => openSettings('recovery')}
              />
            </>
          )}
          {embedded && desktop ? null : filterBar}
          {message ? <Notice message={message} /> : null}
          <View
            ref={tabContentRef}
            layout={desktop ? { gap: metrics.groupGap, overflow: 'hidden' } : { gap: 12 }}
            style={{ cornerRadius: desktop ? metrics.groupRadius : 0 }}
          >
            {filter === 'files'
              ? files.map((file, index) => (
                  <SettingsRow
                    key={file.uri}
                    title={file.name}
                    subtitle={file.folder}
                    value={formatSize(file.size)}
                    last={index === files.length - 1}
                  />
                ))
              : null}
            {filter !== 'files' ? (
              <>
                {titles.map((title) => (
                  <View
                    key={title.id}
                    layout={{
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      paddingRight: 6,
                      paddingVertical: 6,
                    }}
                    style={{ background: colors.surface, cornerRadius: desktop ? metrics.rowRadius : 14 }}
                  >
                    <Pressable
                      onPress={() => navigation.push('Title', { id: title.id })}
                      layout={{ flex: 1, flexDirection: 'row', gap: 14, padding: 12 }}
                    >
                      <Poster title={title} width={58} height={87} radius={6} />
                      <View layout={{ flex: 1, gap: 4, justifyContent: 'center' }}>
                        <Text weight="bold" fontSize={16} color={colors.ink} numberOfLines={2}>
                          {title.name}
                        </Text>
                        <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                          {`${title.kind === 'series' ? 'TV show' : 'Movie'}${title.year ? ` · ${title.year}` : ''}`}
                        </Text>
                        <Text
                          weight="regular"
                          fontSize={12}
                          lineHeight={18}
                          color={title.tmdbId ? colors.muted : colors.amber}
                        >
                          {title.tmdbId ? 'Identified with TMDB' : 'Choose the correct title'}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => setAction(title)}
                      layout={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginTop: 6,
                      }}
                    >
                      <Icon source={moreIcon} size={19} color={colors.muted} />
                    </Pressable>
                  </View>
                ))}
              </>
            ) : null}
            {(filter === 'files' ? files.length === 0 : titles.length === 0) ? (
              <Text fontSize={14} lineHeight={21} color={colors.muted}>
                {filter === 'review'
                  ? 'No titles need attention.'
                  : 'No titles yet. Add a video here, or connect a folder in Settings.'}
              </Text>
            ) : null}
          </View>
        </SettingsScroll>
      </View>
      {macOS ? (
        pickKindSheet ? <LibraryDialog onClose={() => setPickKindSheet(false)} /> : null
      ) : (
        <BottomSheet
          menu
          open={pickKindSheet}
          title="Add media folder"
          onClose={() => setPickKindSheet(false)}
        >
          <View layout={tv ? undefined : { paddingHorizontal: 8, paddingBottom: 12, gap: 6 }}>
            {tv ? null : (
              <Text
                weight="regular"
                fontSize={13}
                lineHeight={19}
                color={colors.muted}
                layout={{ paddingHorizontal: 6, paddingBottom: 4 }}
              >
                Choose what kind of videos are in this folder before picking it.
              </Text>
            )}
            <SheetRow label="Movies" onPress={() => void add('movies')} />
            <SheetRow label="TV shows" onPress={() => void add('tv')} />
          </View>
        </BottomSheet>
      )}
      <BottomSheet menu open={!!action} title={action?.name ?? 'Title'} onClose={() => setAction(null)}>
        <SheetRow
          label={action?.tmdbId ? 'Edit title match' : 'Identify / edit'}
          onPress={() => {
            if (!action) return
            const id = action.id
            setAction(null)
            navigation.push('IdentifyTitle', { id })
          }}
        />
        <SheetRow
          label="Hide from library"
          onPress={() => {
            if (!action) return
            toggleHidden(action.id)
            setAction(null)
          }}
        />
      </BottomSheet>
    </View>
  )
}

function ScanPage() {
  const colors = useColors()
  const split = useContext(SettingsSplit) > 0
  const { libraryRoots, refreshLibrary } = useApp()
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const scan = async (uri?: string) => {
    if (scanning) return
    setScanning(true)
    setMessage('')
    try {
      const result = await refreshLibrary(uri)
      setMessage(
        `${result.scanned} folders scanned · ${result.videos} videos · ${result.unavailable.length} unavailable`,
      )
    } catch {
      setMessage('Couldn’t scan these folders. Check folder access and try again.')
    } finally {
      setScanning(false)
    }
  }
  const scanAll = (
    <PrimaryButton
      label={scanning ? 'Scanning…' : 'Scan all'}
      disabled={scanning || !libraryRoots.length}
      onPress={() => scan()}
    />
  )
  const folderRows = (
      <SettingsGroup>
        {libraryRoots.map((folder, index) => (
          <SettingsRow
            key={folder.uri}
            title={folder.name}
            subtitle={folder.kind === 'tv' ? 'TV shows' : 'Movies'}
            last={index === libraryRoots.length - 1}
          >
            <CircleButton
              icon={refreshIcon}
              onPress={() => scan(folder.uri)}
              size={desktop ? 30 : 44}
              iconSize={desktop ? 15 : 20}
              background={desktop ? colors.tonal : undefined}
            />
          </SettingsRow>
        ))}
      </SettingsGroup>
  )
  return (
    <SettingsScroll>
      {desktop ? (
        <SettingsSection
          title="Libraries"
          action={
            <Button
              label={scanning ? 'Scanning…' : 'Scan all'}
              icon={refreshIcon}
              size="compact"
              variant="tonal"
              disabled={scanning || !libraryRoots.length}
              onPress={() => scan()}
            />
          }
        >
          {folderRows}
        </SettingsSection>
      ) : (
        <>
          {split ? scanAll : null}
          {folderRows}
        </>
      )}
      {!libraryRoots.length ? (
        <Notice message="Add a media folder to scan it here." />
      ) : null}
      {split || desktop ? null : scanAll}
      {message ? <Notice message={message} /> : null}
    </SettingsScroll>
  )
}

function DeviceSettingsPage() {
  const navigation = useNavigation<Stack>()
  const { localTitles, hidden, refreshLibrary } = useApp()
  const [scanning, setScanning] = useState(false)
  const [message, setMessage] = useState('')
  const reviewCount = localTitles.filter(
    (title) => !title.tmdbId && !hidden.includes(title.id),
  ).length
  const push = (page: SettingsPage) => navigation.push('SettingsPage', { page })

  return (
    <SettingsScroll top={4} bottom={42}>
      <SettingsSectionLabel>Local media</SettingsSectionLabel>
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
          onPress={() => navigation.navigate('Storage')}
        />
        <SettingsRow
          title="Reconnect media"
          icon={refreshIcon}
          navigation
          onPress={() => navigation.navigate('LibraryRecovery')}
          last
        />
      </SettingsGroup>

      <SettingsSectionLabel>Library preferences</SettingsSectionLabel>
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
          last
        />
      </SettingsGroup>
      {message ? <Notice message={message} /> : null}
    </SettingsScroll>
  )
}

function AboutSettingsPage() {
  return (
    <SettingsScroll top={4} bottom={42}>
      <AppUpdateSection showSectionLabel={false} />
    </SettingsScroll>
  )
}
