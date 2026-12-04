import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useState } from 'react'
import castIcon from '../assets/icons/cast.svg'
import checkIcon from '../assets/icons/check.svg'
import downloadIcon from '../assets/icons/download.svg'
import eyeOffIcon from '../assets/icons/eye-off.svg'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import infoIcon from '../assets/icons/info.svg'
import refreshIcon from '../assets/icons/refresh.svg'
import trashIcon from '../assets/icons/trash.svg'
import tvIcon from '../assets/icons/tv.svg'
import { AppearanceSelector } from '../components/AppearanceSelector'
import { Chip, CircleButton, PrimaryButton, SecondaryButton } from '../components/Buttons'
import { FluxMark } from '../components/Brand'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { Poster } from '../components/Poster'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import { Text } from '../components/Text'
import { Toggle } from '../components/Toggle'
import {
  demoFiles,
  getTitle,
  libraryFolders,
  type Title,
} from '../data/catalog'
import type { RootStackParamList, SettingsPage } from '../navigation'
import { useApp, type LibrarySource, type ThemePreference, type WatchingMode } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const titles: Record<SettingsPage, string> = {
  'watching-mode': 'Watching mode',
  appearance: 'Appearance',
  playback: 'Playback',
  server: 'Flux Server',
  family: 'Kids & family',
  hidden: 'Hidden titles',
  folders: 'Media folders',
  metadata: 'Metadata & markers',
  updates: 'App updates',
  sync: 'Sync',
  downloads: 'Downloads',
  'download-accounts': 'Download accounts',
  report: 'Library report',
  scan: 'Scan library',
  licenses: 'Licenses',
  about: 'About Flux',
}

const modeDescriptions: Record<WatchingMode, string> = {
  local: 'Watch videos from your media folders. Keep online browsing and streaming out of the way.',
  hybrid: 'Your media folders and the online catalog together. Add folders now or whenever you’re ready.',
  online: 'Browse and watch online. No folders, library scans or local playback settings.',
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function SettingsPageScreen({ route }: { route: { params: { page: SettingsPage } } }) {
  const page = route.params.page
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={titles[page]} onBack={() => navigation.goBack()} />
      <PageBody page={page} />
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
    toggleHidden,
    downloads,
    toggleDownload,
    libraryRoots,
    addLibraryFolder,
    refreshLibrary,
    removeLibraryFolder,
    serverSession,
    serverStatus,
    serverError,
    connectServer,
    disconnectServer,
    refreshServer,
  } = useApp()
  const [url, setUrl] = useState(preferences.serverUrl)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [serverAuth, setServerAuth] = useState<'pairing' | 'password'>('pairing')
  const [pairCode, setPairCode] = useState('')
  const [serverUser, setServerUser] = useState('')
  const [serverPassword, setServerPassword] = useState('')

  if (page === 'watching-mode') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted} layout={{ paddingBottom: 4 }}>
            Choose your Flux experience. You can change it later.
          </Text>
          {(['local', 'hybrid', 'online'] as WatchingMode[]).map((mode) => {
            const active = preferences.mode === mode
            return (
              <Pressable
                key={mode}
                onPress={() => setPreference('mode', mode)}
                layout={{ padding: 18, gap: 5, borderWidth: 2 }}
                style={{ background: active ? colors.surface : colors.canvas, borderColor: active ? colors.brand : colors.line, cornerRadius: 18 }}
              >
                <Text weight="bold" fontSize={18} color={colors.ink}>
                  {mode === 'local' ? 'Local only' : mode === 'hybrid' ? 'Hybrid' : 'Online'}
                </Text>
                <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted}>{modeDescriptions[mode]}</Text>
              </Pressable>
            )
          })}
          <SettingsSectionLabel>Library source</SettingsSectionLabel>
          <SettingsGroup>
            {(['all', 'device', 'server', 'online'] as LibrarySource[]).map((source, index) => (
              <SettingsRow
                key={source}
                title={source === 'all' ? 'All sources' : source === 'device' ? 'This device' : source === 'server' ? 'Flux Server' : 'Online'}
                selected={preferences.source === source}
                onPress={() => setPreference('source', source)}
                last={index === 3}
              />
            ))}
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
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

  if (page === 'playback') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <SettingsSectionLabel>Seeking</SettingsSectionLabel>
          <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[5, 10, 15, 20, 30, 60].map((value) => (
              <Chip key={value} label={`${value}s`} selected={preferences.seekSeconds === value} onPress={() => setPreference('seekSeconds', value)} />
            ))}
          </View>
          <SettingsSectionLabel>Audio and subtitles</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="Preferred audio language" value={preferences.audioLanguage} onPress={() => setPreference('audioLanguage', preferences.audioLanguage === 'File default' ? 'English' : 'File default')} />
            <SettingsRow title="Automatic subtitles">
              <Toggle value={preferences.autoSubtitles} onValueChange={(value) => setPreference('autoSubtitles', value)} />
            </SettingsRow>
            <SettingsRow title="Preferred subtitle language" value={preferences.subtitleLanguage} onPress={() => setPreference('subtitleLanguage', preferences.subtitleLanguage === 'English' ? 'Spanish' : 'English')} last />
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
            <SettingsRow title="Autoplay online">
              <Toggle value={preferences.onlineAutoplay} onValueChange={(value) => setPreference('onlineAutoplay', value)} />
            </SettingsRow>
          </SettingsGroup>
          <SettingsSectionLabel>Downloads</SettingsSectionLabel>
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            {(['4K', '1080p', '720p'] as const).map((quality) => (
              <Chip key={quality} label={quality} selected={preferences.downloadQuality === quality} onPress={() => setPreference('downloadQuality', quality)} />
            ))}
          </View>
          <SettingsGroup>
            <SettingsRow title="Wi-Fi only">
              <Toggle value={preferences.downloadsOnWifiOnly} onValueChange={(value) => setPreference('downloadsOnWifiOnly', value)} />
            </SettingsRow>
            <SettingsRow
              title="Downloaded titles"
              icon={downloadIcon}
              navigation
              onPress={() => navigation.navigate('SettingsPage', { page: 'downloads' })}
            />
            <SettingsRow
              title="Download accounts"
              icon={downloadIcon}
              navigation
              onPress={() => navigation.navigate('SettingsPage', { page: 'download-accounts' })}
              last
            />
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'server') {
    const connected = Boolean(serverSession)
    const connect = async () => {
      setBusy(true)
      setMessage('')
      try {
        await connectServer(
          url,
          serverAuth === 'pairing'
            ? { kind: 'pairing', code: pairCode }
            : { kind: 'password', username: serverUser, password: serverPassword },
        )
        setMessage('Connected to Flux Server.')
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not connect to the server.')
      } finally {
        setBusy(false)
      }
    }
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
          <View layout={{ alignItems: 'center', gap: 8, paddingVertical: 14 }}>
            <View layout={{ width: 72, height: 72, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.surface, cornerRadius: 999 }}>
              <FluxMark size={38} />
            </View>
            <Text weight="bold" fontSize={20} color={colors.ink}>{connected ? 'Connected' : 'Not connected'}</Text>
            <Text weight="regular" fontSize={12} color={colors.muted}>
              {connected && serverSession
                ? `${serverSession.user.username} · ${serverSession.address.replace(/^https?:\/\//, '')}`
                : 'Enter the address of your Flux Server'}
            </Text>
          </View>

          {connected ? (
            <>
              <View layout={{ flexDirection: 'row', gap: 8 }}>
                <View layout={{ flex: 1 }}>
                  <SecondaryButton label="Disconnect" onPress={async () => { await disconnectServer(); setMessage('Disconnected.') }} />
                </View>
                <View layout={{ flex: 1 }}>
                  <PrimaryButton label={serverStatus === 'loading' ? 'Refreshing…' : 'Refresh library'} onPress={() => void refreshServer()} />
                </View>
              </View>
              <Notice message="Hybrid mode combines this server with folders on this device. Titles stream from the server with your paired session." />
            </>
          ) : (
            <>
              <View layout={{ minHeight: 50, justifyContent: 'center', paddingLeft: 14, paddingRight: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                <TextInput
                  defaultValue={url || preferences.serverUrl}
                  placeholder="https://192.168.1.20:8766"
                  onTextChanged={(change) => setUrl(change.text)}
                  layout={{ height: 50 }}
                />
              </View>
              <View layout={{ height: 46, flexDirection: 'row', padding: 3, gap: 2 }} style={{ background: colors.surface, cornerRadius: 999 }}>
                {([
                  ['pairing', 'Pairing code'],
                  ['password', 'Account'],
                ] as const).map(([value, label]) => {
                  const active = serverAuth === value
                  return (
                    <Pressable
                      key={value}
                      onPress={() => setServerAuth(value)}
                      layout={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                      style={{ background: active ? colors.ink : undefined, cornerRadius: 999 }}
                    >
                      <Text weight={active ? 'bold' : 'medium'} fontSize={13} color={active ? colors.canvas : colors.muted}>{label}</Text>
                    </Pressable>
                  )
                })}
              </View>
              {serverAuth === 'pairing' ? (
                <>
                  <View layout={{ minHeight: 50, justifyContent: 'center', paddingLeft: 14, paddingRight: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                    <TextInput
                      defaultValue={pairCode}
                      placeholder="Pairing code"
                      onTextChanged={(change) => setPairCode(change.text)}
                      layout={{ height: 50 }}
                    />
                  </View>
                  <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>Create a code in the server’s Settings → Devices panel.</Text>
                </>
              ) : (
                <>
                  <View layout={{ minHeight: 50, justifyContent: 'center', paddingLeft: 14, paddingRight: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                    <TextInput
                      defaultValue={serverUser}
                      placeholder="Username"
                      onTextChanged={(change) => setServerUser(change.text)}
                      layout={{ height: 50 }}
                    />
                  </View>
                  <View layout={{ minHeight: 50, justifyContent: 'center', paddingLeft: 14, paddingRight: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                    <TextInput
                      defaultValue={serverPassword}
                      placeholder="Password"
                      onTextChanged={(change) => setServerPassword(change.text)}
                      layout={{ height: 50 }}
                    />
                  </View>
                </>
              )}
              <PrimaryButton
                label={busy || serverStatus === 'loading' ? 'Connecting…' : 'Connect'}
                disabled={busy || serverStatus === 'loading'}
                onPress={() => void connect()}
              />
            </>
          )}
          {message || serverError ? <Notice message={message || serverError} /> : null}
          <SettingsSectionLabel>Remote control</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="Control another device" icon={castIcon} value="Living Room" onPress={() => navigation.push('Remote')} />
            <SettingsRow title="Server version" icon={infoIcon} value={connected ? '1.0.0' : '—'} onPress={() => {}} last />
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'family') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Notice message="Titles above the limit are hidden and blocked. Changes are PIN-protected." />
          <SettingsGroup>
            {(['off', 'kids', 'teens'] as const).map((level, index) => (
              <SettingsRow
                key={level}
                title={level === 'off' ? 'Off' : level === 'kids' ? 'Kids' : 'Teens'}
                subtitle={level === 'off' ? 'Show everything in the library' : level === 'kids' ? 'G, PG, TV-PG and TV-Y only' : 'Everything below 18+'}
                selected={preferences.familyLevel === level}
                onPress={() => setPreference('familyLevel', level)}
                last={index === 2}
              />
            ))}
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'hidden') {
    const items = hidden.map(getTitle).filter((title): title is Title => Boolean(title))
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12, flexGrow: 1 }}>
          {items.length ? items.map((title) => (
            <View key={title.id} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }} style={{ background: colors.surface, cornerRadius: 16 }}>
              <Poster title={title} width={46} height={69} radius={8} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="bold" fontSize={14} color={colors.ink}>{title.name}</Text>
                <Text weight="regular" fontSize={12} color={colors.muted}>{`${title.year} · ${title.kind === 'series' ? 'TV Show' : 'Movie'}`}</Text>
              </View>
              <CircleButton icon={eyeOffIcon} onPress={() => toggleHidden(title.id)} size={38} iconSize={18} />
            </View>
          )) : (
            <EmptyState icon={eyeOffIcon} title="Nothing hidden" message="Titles you hide from your library will appear here. Open a title and use its menu to hide it." />
          )}
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'folders') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Text weight="regular" fontSize={13} lineHeight={20} color={colors.muted}>Videos stay in their original folders. Flux reads them without moving or changing a file.</Text>
          {libraryRoots.map((root) => {
            const bytes = root.files.reduce((sum, file) => sum + (file.size || 0), 0)
            return (
              <View key={root.uri} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }} style={{ background: colors.surface, cornerRadius: 16 }}>
                <Icon source={folderIcon} size={22} color={colors.muted} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink}>{root.name}</Text>
                  <Text weight="regular" fontSize={11.5} color={colors.muted}>
                    {`${root.files.length} ${root.files.length === 1 ? 'video' : 'videos'}${bytes ? ` · ${formatSize(bytes)}` : ''}`}
                  </Text>
                </View>
                <CircleButton icon={trashIcon} onPress={() => removeLibraryFolder(root.uri)} size={36} iconSize={16} background={colors.elevated} />
              </View>
            )
          })}
          <PrimaryButton
            label={busy ? 'Opening folder picker…' : 'Add media folder'}
            disabled={busy}
            onPress={async () => {
              setBusy(true)
              setMessage('')
              try {
                await addLibraryFolder()
                setMessage(libraryRoots.length ? 'Folder scanned and added.' : 'Folder scanned.')
              } catch (error) {
                setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
              } finally {
                setBusy(false)
              }
            }}
          />
          {message ? <Notice message={message} /> : null}
          <SettingsGroup>
            <SettingsRow title="Scan library" icon={refreshIcon} onPress={() => void refreshLibrary()} />
            <SettingsRow title="Reconnect media" icon={hardDriveIcon} onPress={() => void refreshLibrary()} last />
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'metadata') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <SettingsGroup>
            <SettingsRow title="Fetch metadata online" icon={filmIcon}>
              <Toggle value={preferences.metadataEnabled} onValueChange={(value) => setPreference('metadataEnabled', value)} />
            </SettingsRow>
            <SettingsRow title="Download artwork">
              <Toggle value={preferences.artworkFetching} onValueChange={(value) => setPreference('artworkFetching', value)} />
            </SettingsRow>
            <SettingsRow title="Skip intros automatically">
              <Toggle value={preferences.skipIntro} onValueChange={(value) => setPreference('skipIntro', value)} />
            </SettingsRow>
          </SettingsGroup>
          <Notice message="Metadata is provided by TMDB. Artwork is cached on this device and refreshed when a title is scanned." />
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'updates') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
          <View layout={{ alignItems: 'center', gap: 6, paddingVertical: 20 }}>
            <FluxMark size={44} />
            <Text weight="bold" fontSize={22} color={colors.ink}>Flux 1.0.0</Text>
            <Text weight="regular" fontSize={12} color={colors.muted}>Nitro Edition · build 1</Text>
          </View>
          <SettingsGroup>
            <SettingsRow title="Channel" value="Stable" />
            <SettingsRow title="Last checked" value="Just now" last />
          </SettingsGroup>
          <PrimaryButton
            label={checking ? 'Checking…' : checked ? 'Up to date' : 'Check for updates'}
            onPress={() => {
              if (checking) return
              setChecking(true)
              setTimeout(() => { setChecking(false); setChecked(true) }, 1400)
            }}
          />
          <Notice message="App updates are delivered as compatible JavaScript bundles; native changes still require a new build." />
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'sync') {
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <SettingsGroup>
            <SettingsRow title="Sync watch progress">
              <Toggle value={preferences.syncEnabled} onValueChange={(value) => setPreference('syncEnabled', value)} />
            </SettingsRow>
            <SettingsRow title="Sync watchlist">
              <Toggle value={preferences.syncEnabled} onValueChange={(value) => setPreference('syncEnabled', value)} />
            </SettingsRow>
          </SettingsGroup>
          <SettingsSectionLabel>Paired devices</SettingsSectionLabel>
          <SettingsGroup>
            <SettingsRow title="Pixel 9 Pro" subtitle="This device · synced just now" value="Active" />
            <SettingsRow title="Living Room TV" subtitle="Last seen 2 hours ago" value="Idle" last />
          </SettingsGroup>
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'downloads') {
    const items = downloads.map(getTitle).filter((title): title is Title => Boolean(title))
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <SettingsGroup>
            <SettingsRow
              title="Download accounts"
              icon={downloadIcon}
              navigation
              onPress={() => navigation.navigate('SettingsPage', { page: 'download-accounts' })}
              last
            />
          </SettingsGroup>
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            {(['4K', '1080p', '720p'] as const).map((quality) => (
              <Chip key={quality} label={quality} selected={preferences.downloadQuality === quality} onPress={() => setPreference('downloadQuality', quality)} />
            ))}
          </View>
          {items.length ? items.map((title) => {
            const file = demoFiles.find((entry) => entry.titleId === title.id)
            return (
              <View key={title.id} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }} style={{ background: colors.surface, cornerRadius: 16 }}>
                <Poster title={title} width={46} height={69} radius={8} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{title.name}</Text>
                  <Text weight="regular" fontSize={11.5} color={colors.muted}>{formatSize(file?.bytes ?? 4_000_000_000)} · {preferences.downloadQuality}</Text>
                </View>
                <CircleButton icon={trashIcon} onPress={() => toggleDownload(title.id)} size={38} iconSize={17} />
              </View>
            )
          }) : (
            <EmptyState icon={downloadIcon} title="No downloads" message="Download a title to watch it without a connection. Downloads stay on this device." />
          )}
        </ScrollViewContent>
      </ScrollView>
    )
  }

  if (page === 'report') return <ReportPage />
  if (page === 'scan') return <ScanPage />
  if (page === 'download-accounts') return <DownloadAccountsPage />

  if (page === 'licenses') {
    const packages = [
      ['NitroUI', 'MIT · Margelo & Callstack'],
      ['React', 'MIT · Meta'],
      ['Archivo', 'OFL 1.1 · Omnibus-Type'],
      ['TMDB artwork', 'The Movie Database'],
      ['HeroUI Native tokens', 'MIT · HeroUI'],
    ]
    return (
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 12 }}>
          {packages.map(([name, detail], index) => (
            <View key={name} layout={{ padding: 14, gap: 3 }} style={{ background: colors.surface, cornerRadius: 14 }}>
              <Text weight="bold" fontSize={14} color={colors.ink}>{name}</Text>
              <Text weight="regular" fontSize={12} color={colors.muted}>{detail}</Text>
              {index === packages.length - 1 ? <Text weight="regular" fontSize={11} color={colors.quiet} layout={{ marginTop: 8 }}>Flux for NitroUI is built with the same design and behavior as the mobile app.</Text> : null}
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    )
  }

  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
        <View layout={{ alignItems: 'center', gap: 8, paddingVertical: 18 }}>
          <FluxMark size={54} />
          <Text weight="black" fontSize={34} color={colors.ink}>Flux</Text>
          <Text weight="medium" fontSize={12} color={colors.muted}>Version 1.0.0 · Nitro Edition</Text>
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

function ReportPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<Stack>()
  const [filter, setFilter] = useState<'all' | 'review' | 'files'>('all')
  const { isHidden } = useApp()
  const titles = demoFiles
    .map((file) => ({ file, title: getTitle(file.titleId) }))
    .filter((entry): entry is { file: typeof demoFiles[number]; title: Title } => Boolean(entry.title) && !isHidden(entry.title!.id))
  const review = titles.filter((entry) => entry.title.tmdbId % 2 === 0)
  const shown = filter === 'review' ? review : titles
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 28, gap: 12 }}>
        <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>Manage videos and title matches.</Text>
        <SettingsRow title="Reconnect missing folders or files" icon={hardDriveIcon} navigation onPress={() => navigation.push('LibraryRecovery')} />
        <View layout={{ height: 46, flexDirection: 'row', padding: 3, gap: 2 }} style={{ background: colors.surface, cornerRadius: 999 }}>
          {([
            ['all', `All titles (${titles.length})`],
            ['review', 'Review'],
            ['files', 'Files'],
          ] as const).map(([key, label]) => {
            const active = filter === key
            return (
              <Pressable
                key={key}
                onPress={() => setFilter(key)}
                layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}
                style={{ background: active ? colors.ink : undefined, cornerRadius: 999 }}
              >
                <Text weight="medium" fontSize={13} color={active ? colors.canvas : colors.muted}>{label}</Text>
              </Pressable>
            )
          })}
        </View>
        {shown.map(({ file, title }) => (
          <View key={file.id} layout={{ gap: 12, padding: 14 }} style={{ background: colors.surface, cornerRadius: 12 }}>
            <View layout={{ flexDirection: 'row', gap: 14 }}>
              <Poster title={title} width={60} height={90} radius={6} />
              <View layout={{ flex: 1, gap: 3 }}>
                <Text weight="bold" fontSize={16} color={colors.ink} numberOfLines={2}>{title.name}</Text>
                <Text weight="regular" fontSize={12} color={colors.muted}>{`${title.kind === 'series' ? 'TV show' : 'Movie'} · ${title.year}`}</Text>
                <Text weight="regular" fontSize={12} color={colors.muted}>
                  {filter === 'review' ? 'Choose the correct title' : 'Identified with TMDB'}
                </Text>
                <Text weight="regular" fontSize={11} color={colors.muted} numberOfLines={1}>{file.name}</Text>
              </View>
            </View>
            <View layout={{ flexDirection: 'row', gap: 8 }}>
              <View layout={{ flex: 1 }}><SecondaryButton label="Identify / edit" onPress={() => {}} /></View>
              <SecondaryButton label="Remove" onPress={() => {}} />
            </View>
          </View>
        ))}
        {!shown.length ? (
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
            {filter === 'review' ? 'No titles need attention.' : 'No titles yet. Add a video here, or connect a folder in Settings.'}
          </Text>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}

function ScanPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [scanning, setScanning] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!scanning) return
    const timer = setTimeout(() => {
      setScanning(false)
      setDone(true)
    }, 1800)
    return () => clearTimeout(timer)
  }, [scanning])
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 28, gap: 16 }}>
        <View layout={{ overflow: 'hidden' }} style={{ background: colors.surface, cornerRadius: 18 }}>
          {libraryFolders.map((folder, index) => (
            <SettingsRow
              key={folder.id}
              title={folder.name}
              subtitle={folder.id === 'tv' || folder.id === 'anime' ? 'TV shows' : 'Movies'}
              last={index === libraryFolders.length - 1}
            >
              <CircleButton
                icon={refreshIcon}
                onPress={() => setScanning(true)}
                size={44}
                iconSize={20}
                background={colors.elevated}
              />
            </SettingsRow>
          ))}
        </View>
        {scanning || done ? (
          <View layout={{ gap: 4, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
            <Text weight="bold" fontSize={15} color={colors.ink}>{scanning ? 'Scanning' : 'Scan complete'}</Text>
            <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
              {scanning ? 'Reading folders and matching artwork…' : '4 folders scanned. 1,930 videos found. 0 new.'}
            </Text>
          </View>
        ) : null}
        <PrimaryButton label={scanning ? 'Scanning…' : 'Scan all'} disabled={scanning} onPress={() => setScanning(true)} />
        <Notice message="Connect a media folder in Settings to scan it here." />
      </ScrollViewContent>
    </ScrollView>
  )
}

function DownloadAccountsPage() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [autoCreate, setAutoCreate] = useState(false)
  const accounts = [
    { name: 'flux-viewer', quota: '8 of 10 left' },
    { name: 'flux-night', quota: '10 of 10 left' },
  ]
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
      <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 28, gap: 12 }}>
        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <View layout={{ flex: 1, gap: 4, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
            <Text weight="medium" fontSize={12} color={colors.muted}>Downloads left</Text>
            <Text weight="bold" fontSize={26} color={colors.ink}>18</Text>
            <Text weight="regular" fontSize={11} color={colors.muted}>of 20</Text>
          </View>
          <View layout={{ flex: 1, gap: 4, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
            <Text weight="medium" fontSize={12} color={colors.muted}>In progress</Text>
            <Text weight="bold" fontSize={26} color={colors.ink}>0</Text>
            <Text weight="regular" fontSize={11} color={colors.muted}>3 downloaded</Text>
          </View>
        </View>
        <SettingsSectionLabel>Accounts</SettingsSectionLabel>
        <View layout={{ overflow: 'hidden' }} style={{ background: colors.surface, cornerRadius: 18 }}>
          {accounts.map((account, index) => (
            <SettingsRow key={account.name} title={account.name} value={account.quota} last={index === accounts.length - 1}>
              <CircleButton icon={trashIcon} onPress={() => {}} size={36} iconSize={16} background={colors.elevated} />
            </SettingsRow>
          ))}
        </View>
        <SecondaryButton label="Add account" onPress={() => {}} />
        <SettingsSectionLabel>Automatic accounts</SettingsSectionLabel>
        <View layout={{ overflow: 'hidden' }} style={{ background: colors.surface, cornerRadius: 18 }}>
          <SettingsRow title="Create when the quota runs out">
            <Toggle value={autoCreate} onValueChange={setAutoCreate} />
          </SettingsRow>
          <SettingsRow
            title="Accounts per 24 hours"
            value="0 of 2 used"
            navigation
            onPress={() => {}}
            last
          />
        </View>
      </ScrollViewContent>
    </ScrollView>
  )
}
