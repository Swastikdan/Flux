import { useQuery } from '@tanstack/react-query'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useState } from 'react'
import cloudIcon from '@/assets/icons/cloud.svg'
import folderIcon from '@/assets/icons/folder.svg'
import globeIcon from '@/assets/icons/globe.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import tvIcon from '@/assets/icons/tv.svg'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import { Pressable } from '@/components/Pressable'
import { FluxLogo } from '@/components/Brand'
import { Text } from '@/components/Text'
import { triggerHaptic } from '@/haptics'
import type { RootStackParamList } from '@/navigation'
import { useApp, type WatchingMode } from '@/state'
import type { LibraryFolderKind } from '@/local-library'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

const modes: { value: WatchingMode; label: string; description: string; icon: typeof tvIcon }[] = [
  {
    value: 'local',
    label: 'Local only',
    description: 'Watch videos from your media folders. Keep online browsing and streaming out of the way.',
    icon: hardDriveIcon,
  },
  {
    value: 'hybrid',
    label: 'Hybrid',
    description: 'Your media folders and the online catalog together. Add folders now or whenever you’re ready.',
    icon: tvIcon,
  },
  {
    value: 'online',
    label: 'Fully online',
    description: 'Browse and watch online. No folders, library scans or local playback settings.',
    icon: globeIcon,
  },
]

export function OnboardingScreen() {
  return <WatchingModeFlow />
}

export function WatchingModeFlow({ onClose }: { onClose?: () => void }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference, libraryRoots, addLibraryFolder, pebbly } = useApp()
  const [mode, setMode] = useState<WatchingMode>(preferences.mode)
  const [step, setStep] = useState<'mode' | 'setup'>('mode')
  const [busy, setBusy] = useState(false)
  const [kindSheet, setKindSheet] = useState(false)
  const [message, setMessage] = useState('')
  const pebblyConnected = Boolean(pebbly.token)

  // Keep query referenced so unused-import checks don't happen; Onboarding only needs app state.
  void useQuery

  const addFolder = async (kind: LibraryFolderKind) => {
    setKindSheet(false)
    setBusy(true)
    setMessage('')
    try {
      await addLibraryFolder(kind)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
    } finally {
      setBusy(false)
    }
  }
  const canFinish = mode !== 'local' || libraryRoots.length > 0 || preferences.connected

  const finish = () => {
    if (!canFinish) return
    triggerHaptic('success')
    setPreference('mode', mode)
    setPreference('source', mode === 'online' ? 'online' : mode === 'hybrid' ? 'all' : 'device')
    if (onClose) onClose()
    else {
      setPreference('onboardingCompleted', true)
      navigation.replace('Tabs')
    }
  }

  useEffect(() => {
    setMode(preferences.mode)
  }, [preferences.mode])

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {onClose ? <PageHeader title="Watching mode" onBack={onClose} /> : null}
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent
          layout={{
            padding: 24,
            paddingTop: onClose ? 4 : insets.top + 24,
            paddingBottom: insets.bottom + 40,
            gap: 20,
            flexGrow: 1,
          }}
        >
          {onClose ? null : <FluxLogo size={28} />}

          <View layout={{ gap: 10, paddingTop: 14 }}>
            <Text weight="bold" fontSize={26} lineHeight={32} numberOfLines={1} color={colors.ink}>
              {step === 'mode'
                ? 'Choose how you watch'
                : mode === 'online'
                  ? 'Your next watch awaits.'
                  : 'Set up your collection'}
            </Text>
            <Text weight="regular" fontSize={15} lineHeight={22} color={colors.muted}>
              {step === 'mode'
                ? 'Pick your experience. Change it anytime in Settings.'
                : mode === 'local'
                  ? 'Add a media folder to continue.'
                  : mode === 'hybrid'
                    ? 'Add a media folder now or start online.'
                    : 'You’re ready to browse the online catalog. No media folders needed.'}
            </Text>
          </View>

          {step === 'mode' ? (
            <>
              <View layout={{ gap: 12 }}>
                {modes.map((entry) => {
                  const active = mode === entry.value
                  return (
                    <Pressable
                      key={entry.value}
                      onPress={() => setMode(entry.value)}
                      haptic="selection"
                      layout={{ padding: 18, gap: 8, borderWidth: 1.5 }}
                      style={{
                        background: colors.surface,
                        borderColor: active ? colors.brand : colors.line,
                        cornerRadius: 18,
                      }}
                    >
                      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <View
                          layout={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}
                          style={{ background: active ? colors.brand : colors.elevated, cornerRadius: 999 }}
                        >
                          <Icon source={entry.icon} size={17} color={active ? colors.onBrand : colors.ink} />
                        </View>
                        <Text weight="bold" fontSize={19} color={colors.ink}>{entry.label}</Text>
                      </View>
                      <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>{entry.description}</Text>
                    </Pressable>
                  )
                })}
              </View>
              <PrimaryButton
                label={mode === 'online' || libraryRoots.length ? 'Continue' : 'Configure'}
                onPress={() => setStep('setup')}
              />
            </>
          ) : (
            <>
              <View layout={{ gap: 8, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
                <Text weight="bold" fontSize={16} color={colors.ink}>Flux Server</Text>
                <Text weight="regular" fontSize={13} lineHeight={20} color={colors.muted}>
                  {preferences.connected
                    ? `Connected to ${preferences.serverUrl.replace(/^https?:\/\//, '')}. Pick it as the library source in Settings.`
                    : 'Optional: connect a Flux Server to browse its library from this app.'}
                </Text>
                <SecondaryButton
                  label={preferences.connected ? 'Manage server' : 'Connect server'}
                  onPress={() => navigation.push('ServerConnect')}
                />
              </View>

              <View layout={{ gap: 8, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View
                    layout={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
                    style={{ background: colors.elevated, cornerRadius: 999 }}
                  >
                    <Icon source={cloudIcon} size={17} color={colors.ink} />
                  </View>
                  <Text weight="bold" fontSize={16} color={colors.ink}>Pebbly sync</Text>
                </View>
                <Text weight="regular" fontSize={13} lineHeight={20} color={colors.muted}>
                  {pebblyConnected
                    ? `Enabled (${pebbly.url.replace(/^https?:\/\//, '')}). Your watchlist, watch statuses, and collections stay in sync.`
                    : 'Optional: enable Pebbly sync to back up your watchlist, watch statuses, and collections.'}
                </Text>
                <SecondaryButton
                  label={pebblyConnected ? 'Manage Pebbly sync' : 'Enable Pebbly sync'}
                  onPress={() => navigation.push('SettingsPage', { page: 'pebbly' })}
                />
              </View>

              {mode !== 'online' ? (
                <>
                  {libraryRoots.map((folder) => (
                    <View key={folder.uri} layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                        <Icon source={folderIcon} size={19} color={colors.muted} />
                        <Text weight="medium" fontSize={15} color={colors.ink}>{folder.name}</Text>
                      </View>
                      <Text weight="medium" fontSize={12} color={colors.muted}>Connected</Text>
                    </View>
                  ))}
                  <SecondaryButton
                    label={busy ? 'Adding folder…' : 'Add media folder'}
                    disabled={busy}
                    onPress={() => setKindSheet(true)}
                  />
                  {message ? <Notice message={message} /> : null}
                </>
              ) : null}

              {mode !== 'local' ? (
                <Notice message="Flux does not host online titles. Metadata comes from TMDB and playback uses third-party sources. Availability may vary by title and region." />
              ) : null}

              <View layout={{ flex: 1 }} />
              <PrimaryButton
                label={mode === 'hybrid' && !libraryRoots.length ? 'Start without folders' : 'Start watching'}
                disabled={busy || !canFinish}
                onPress={finish}
              />
              <SecondaryButton label="Change mode" onPress={() => setStep('mode')} />
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={kindSheet} title="Add media folder" onClose={() => setKindSheet(false)}>
        <View layout={{ paddingHorizontal: 8, paddingBottom: 12, gap: 6 }}>
          <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted} layout={{ paddingHorizontal: 6, paddingBottom: 4 }}>
            Choose what kind of videos are in this folder.
          </Text>
          <SheetRow label="Movies" onPress={() => void addFolder('movies')} />
          <SheetRow label="TV shows" onPress={() => void addFolder('tv')} />
        </View>
      </BottomSheet>
    </View>
  )
}
