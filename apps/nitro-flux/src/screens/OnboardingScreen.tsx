import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import castIcon from '../assets/icons/cast.svg'
import folderIcon from '../assets/icons/folder.svg'
import { PrimaryButton, SecondaryButton } from '../components/Buttons'
import { FluxLogo } from '../components/Brand'
import { Icon } from '../components/Icon'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import type { RootStackParamList } from '../navigation'
import { useApp, type WatchingMode } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

const modes: { value: WatchingMode; label: string; description: string }[] = [
  { value: 'local', label: 'Local only', description: 'Watch videos from your media folders. Keep online browsing and streaming out of the way.' },
  { value: 'hybrid', label: 'Hybrid', description: 'Your media folders and the online catalog together. Add folders now or whenever you’re ready.' },
  { value: 'online', label: 'Online', description: 'Browse and watch online. No folders, library scans or local playback settings.' },
]

export function OnboardingScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, setPreference } = useApp()
  const [mode, setMode] = useState<WatchingMode>(preferences.mode)

  const finish = (skipped = false) => {
    if (!skipped) setPreference('mode', mode)
    setPreference('onboardingCompleted', true)
    navigation.replace('Tabs')
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 24, paddingTop: insets.top + 44, paddingBottom: insets.bottom + 36, gap: 22 }}>
          <FluxLogo size={28} />
          <View layout={{ gap: 8, paddingTop: 16 }}>
            <Text weight="black" fontSize={38} lineHeight={43} color={colors.ink}>How do you like to watch?</Text>
            <Text weight="regular" fontSize={15} lineHeight={23} color={colors.muted}>
              Choose your Flux experience. You can change it later in Settings.
            </Text>
          </View>

          <View layout={{ gap: 10 }}>
            {modes.map((entry) => {
              const active = mode === entry.value
              return (
                <Pressable
                  key={entry.value}
                  onPress={() => setMode(entry.value)}
                  layout={{ padding: 18, gap: 5, borderWidth: 2 }}
                  style={{
                    background: active ? colors.surface : colors.canvas,
                    borderColor: active ? colors.brand : colors.line,
                    cornerRadius: 18,
                  }}
                >
                  <Text weight="bold" fontSize={18} color={colors.ink}>{entry.label}</Text>
                  <Text weight="regular" fontSize={13} lineHeight={19} color={colors.muted}>{entry.description}</Text>
                </Pressable>
              )
            })}
          </View>

          <View layout={{ gap: 10, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
            <Text weight="bold" fontSize={15} color={colors.ink}>Your library</Text>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon source={folderIcon} size={19} color={colors.muted} />
              <Text weight="regular" fontSize={13} color={colors.muted} layout={{ flex: 1 }}>Movies and TV Shows are connected</Text>
              <Text weight="medium" fontSize={11} color={colors.success}>Ready</Text>
            </View>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon source={castIcon} size={19} color={colors.muted} />
              <Text weight="regular" fontSize={13} color={colors.muted} layout={{ flex: 1 }}>Flux Server · demo.flux.local</Text>
              <Pressable onPress={() => navigation.push('SettingsPage', { page: 'server' })} layout={{ padding: 4 }}>
                <Text weight="bold" fontSize={12} color={colors.ink}>Manage</Text>
              </Pressable>
            </View>
          </View>

          <View layout={{ flex: 1 }} />
          <PrimaryButton label="Start watching" onPress={() => finish()} />
          <SecondaryButton label="Skip setup" onPress={() => finish(true)} />
          <Text weight="regular" fontSize={11} lineHeight={16} textAlign="center" color={colors.quiet}>
            Flux does not host titles. Metadata comes from TMDB; this Nitro build uses a demo catalog.
          </Text>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
