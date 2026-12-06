import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import folderIcon from '@/assets/icons/folder.svg'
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
import { glass, useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

const modes: { value: WatchingMode; label: string; description: string }[] = [
  { value: 'local', label: 'Local only', description: 'Watch videos from your media folders. Keep online browsing and streaming out of the way.' },
  { value: 'hybrid', label: 'Hybrid', description: 'Your media folders and the online catalog together. Add folders now or whenever you’re ready.' },
  { value: 'online', label: 'Fully online', description: 'Browse and watch online. No folders, library scans or local playback settings.' },
]

export function OnboardingScreen() {
  return <WatchingModeFlow />
}

export function WatchingModeFlow({ onClose }: { onClose?: () => void }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference, libraryRoots, addLibraryFolder } = useApp()
  const [mode, setMode] = useState<WatchingMode>(preferences.mode)
  const [step, setStep] = useState<'mode' | 'setup'>('mode')
  const [busy, setBusy] = useState(false)
  const [kindSheet, setKindSheet] = useState(false)
  const [message, setMessage] = useState('')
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

          <View layout={{ gap: 12, paddingTop: 20 }}>
            <Text weight="bold" fontSize={34} lineHeight={40} color={colors.ink}>
              {step === 'mode'
                ? 'How do you like to watch?'
                : mode === 'online'
                  ? 'Your next watch awaits.'
                  : 'Make room for your collection.'}
            </Text>
            <Text weight="regular" fontSize={16} lineHeight={24} color={colors.muted}>
              {step === 'mode'
                ? 'Choose your Flux experience. You can change it later in Settings.'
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
                      layout={{ padding: 20, gap: 8, borderWidth: active ? 1.5 : 0.75 }}
                      style={{
                        background: active ? glass.lens : glass.surface,
                        borderColor: active ? glass.borderStrong : glass.borderSoft,
                        cornerRadius: 18,
                      }}
                    >
                      <Text weight="bold" fontSize={20} color={colors.ink}>{entry.label}</Text>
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
              <View layout={{ gap: 8, padding: 16, borderWidth: 0.75 }} style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 18 }}>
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
