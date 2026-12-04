import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import castIcon from '../assets/icons/cast.svg'
import folderIcon from '../assets/icons/folder.svg'
import { PrimaryButton, SecondaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import type { RootStackParamList } from '../navigation'
import { useApp, type WatchingMode } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const modes: { value: WatchingMode; label: string; description: string }[] = [
  { value: 'local', label: 'Local only', description: 'Watch videos from your media folders. Keep online browsing and streaming out of the way.' },
  { value: 'hybrid', label: 'Hybrid', description: 'Your media folders and the online catalog together. Add folders now or whenever you’re ready.' },
  { value: 'online', label: 'Fully online', description: 'Browse and watch online. No folders, library scans or local playback settings.' },
]

export function OnboardingScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference, libraryRoots, addLibraryFolder } = useApp()
  const [mode, setMode] = useState<WatchingMode>(preferences.mode)
  const [step, setStep] = useState<'mode' | 'setup'>('mode')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const canFinish = mode !== 'local' || libraryRoots.length > 0

  const finish = () => {
    if (!canFinish) return
    setPreference('mode', mode)
    setPreference('source', mode === 'online' ? 'online' : mode === 'hybrid' ? 'all' : 'device')
    setPreference('onboardingCompleted', true)
    navigation.replace('Tabs')
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent
          layout={{
            padding: 24,
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 40,
            gap: 20,
            flexGrow: 1,
          }}
        >
          <Text weight="black" fontSize={26} color={colors.ink}>Flux</Text>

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
                      layout={{ padding: 20, gap: 8, borderWidth: 2 }}
                      style={{
                        background: active ? colors.surface : colors.canvas,
                        borderColor: active ? colors.ink : colors.line,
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
              <View layout={{ gap: 8, padding: 16, borderWidth: 1 }} style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 18 }}>
                <Text weight="bold" fontSize={16} color={colors.ink}>Flux Server</Text>
                <Text weight="regular" fontSize={13} lineHeight={20} color={colors.muted}>
                  {preferences.connected
                    ? `Connected to ${preferences.serverUrl.replace(/^https?:\/\//, '')}. Pick it as the library source in Settings.`
                    : 'Optional: connect a Flux Server to browse its library from this app.'}
                </Text>
                <SecondaryButton
                  label={preferences.connected ? 'Manage server' : 'Connect server'}
                  onPress={() => navigation.push('SettingsPage', { page: 'server' })}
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
                      <Text weight="medium" fontSize={12} color={colors.muted}>
                        {`${folder.files.length} ${folder.files.length === 1 ? 'video' : 'videos'}`}
                      </Text>
                    </View>
                  ))}
                  <SecondaryButton
                    label={busy ? 'Scanning folder…' : 'Add media folder'}
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true)
                      setMessage('')
                      try {
                        await addLibraryFolder()
                      } catch (error) {
                        setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
                      } finally {
                        setBusy(false)
                      }
                    }}
                  />
                  {message ? <Notice message={message} /> : null}
                  {preferences.connected ? (
                    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Icon source={castIcon} size={19} color={colors.muted} />
                      <Text weight="regular" fontSize={13} color={colors.muted} layout={{ flex: 1 }}>
                        Flux Server · {preferences.serverUrl.replace(/^https?:\/\//, '')}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : null}

              {mode !== 'local' ? (
                <Notice message="Flux does not host online titles. Metadata comes from TMDB and playback uses third-party sources. Availability may vary by title and region." />
              ) : null}

              <View layout={{ flex: 1 }} />
              <PrimaryButton
                label={mode === 'hybrid' && !libraryRoots.length ? 'Start without folders' : 'Start watching'}
                disabled={!canFinish}
                onPress={finish}
              />
              <SecondaryButton label="Change mode" onPress={() => setStep('mode')} />
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
