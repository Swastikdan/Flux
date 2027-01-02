import { desktop } from '@/desktop'
import { DesktopFrame, DesktopProvider, DesktopTabs } from '@/DesktopShell'
import { PhoneUpdateProvider } from '@/components/PhoneUpdate'
import { IsRestoringProvider, QueryClientProvider } from '@tanstack/react-query'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { View } from 'nitro-ui-renderer'
import { Component, useEffect, useState, type ComponentType, type ErrorInfo, type PropsWithChildren } from 'react'
import { FluxStorage } from 'app-fluxstorage'
import { Platform } from 'nitro-ui-core'
import type { RootStackParamList } from '@/navigation'
import { getMetadataPreferences } from '@/online'
import { hydrateQueryCache, queryClient } from '@/query'
import { PrimaryButton } from '@/components/Buttons'
import { withPageEnter } from '@/components/PageTransition'
import { MotionProvider } from '@/components/Shimmer'
import { Text } from '@/components/Text'
import { DownloadsScreen } from '@/screens/DownloadsScreen'
import { BrowseScreen } from '@/screens/BrowseScreen'
import { CalendarScreen } from '@/screens/CalendarScreen'
import { CollectionScreen, CollectionsScreen } from '@/screens/CollectionsScreen'
import { CustomCollectionScreen } from '@/screens/CustomCollectionScreen'
import { LibraryRecoveryScreen } from '@/screens/LibraryRecoveryScreen'
import { IdentifyTitleScreen } from '@/screens/IdentifyTitleScreen'
import { OnboardingScreen } from '@/screens/OnboardingScreen'
import { PlayerScreen } from '@/screens/PlayerScreen'
import { ServerConnectScreen } from '@/screens/ServerConnectScreen'
import { SettingsPageScreen } from '@/screens/SettingsPageScreen'
import { StorageScreen } from '@/screens/StorageScreen'
import { TabsScreen } from '@/screens/TabsScreen'
import { TitleScreen } from '@/screens/TitleScreen'
import { AppProvider, useApp } from '@/state'
import { useColors } from '@/theme'

const Stack = createStackNavigator<RootStackParamList>()

function pushedScreen<Props extends object>(
  Screen: ComponentType<Props>,
  layout: 'hero' | 'form' | 'grid' = 'grid',
) {
  if (!desktop) return withPageEnter(Screen)
  return withPageEnter(function DesktopPage(props: Props) {
    return (
      <DesktopFrame detail hero={layout === 'hero'}>
        <View layout={{ flex: 1, width: '100%', maxWidth: layout === 'form' ? 800 : undefined, alignSelf: 'center' }}>
          <Screen {...props} />
        </View>
      </DesktopFrame>
    )
  })
}

const PushedTitleScreen = pushedScreen(TitleScreen, 'hero')
const PushedCollectionsScreen = pushedScreen(CollectionsScreen)
const PushedCollectionScreen = pushedScreen(CollectionScreen)
const PushedCustomCollectionScreen = pushedScreen(CustomCollectionScreen)
const PushedCalendarScreen = pushedScreen(CalendarScreen)
const PushedStorageScreen = pushedScreen(StorageScreen, 'form')
const PushedLibraryRecoveryScreen = pushedScreen(LibraryRecoveryScreen, 'form')
const PushedIdentifyTitleScreen = pushedScreen(IdentifyTitleScreen, 'form')
const PushedServerConnectScreen = pushedScreen(ServerConnectScreen, 'form')
const PushedDownloadsScreen = pushedScreen(DownloadsScreen)
const PushedBrowseScreen = pushedScreen(BrowseScreen)
const PushedSettingsPageScreen = pushedScreen(SettingsPageScreen, 'form')

function StartupFailure({ retry }: { retry: () => void }) {
  const colors = useColors()
  return (
    <View
      layout={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16 }}
      style={{ background: colors.canvas }}
    >
      <Text weight="bold" fontSize={24}>
        Flux couldn’t open. Try again, or restart the app.
      </Text>
      <PrimaryButton label="Reload Flux" onPress={retry} />
    </View>
  )
}

class StartupBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, { componentStack }: ErrorInfo) {
    console.error('Flux render failed', error, componentStack)
  }

  render() {
    return this.state.failed ? (
      <StartupFailure retry={() => this.setState({ failed: false })} />
    ) : (
      this.props.children
    )
  }
}

function Root() {
  useEffect(() => {
    // Confirm only after the navigation tree survives startup.
    if (Platform.OS !== 'android' && !desktop) return
    const timer = setTimeout(() => FluxStorage.confirmUiUpdate(), 5000)
    return () => clearTimeout(timer)
  }, [])
  const { preferences } = useApp()
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={preferences.onboardingCompleted ? 'Tabs' : 'Onboarding'}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="Onboarding" component={OnboardingScreen} />
        <Stack.Screen name="Tabs" component={desktop ? DesktopTabs : TabsScreen} />
        <Stack.Screen name="Title" component={PushedTitleScreen} />
        <Stack.Screen name="Player" component={PlayerScreen} />
        <Stack.Screen name="Collections" component={PushedCollectionsScreen} />
        <Stack.Screen name="Collection" component={PushedCollectionScreen} />
        <Stack.Screen name="CustomCollection" component={PushedCustomCollectionScreen} />
        <Stack.Screen name="Calendar" component={PushedCalendarScreen} />
        <Stack.Screen name="Downloads" component={PushedDownloadsScreen} />
        <Stack.Screen name="Storage" component={PushedStorageScreen} />
        <Stack.Screen name="LibraryRecovery" component={PushedLibraryRecoveryScreen} />
        <Stack.Screen name="IdentifyTitle" component={PushedIdentifyTitleScreen} />
        <Stack.Screen name="ServerConnect" component={PushedServerConnectScreen} />
        <Stack.Screen name="Browse" component={PushedBrowseScreen} />
        <Stack.Screen name="SettingsPage" component={PushedSettingsPageScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export function App() {
  const [restoring, setRestoring] = useState(true)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        const { language, region, certificationRegion } = getMetadataPreferences()
        try {
          hydrateQueryCache(language, region, certificationRegion)
        } finally {
          setRestoring(false)
        }
      }, 0)
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <StartupBoundary>
        <IsRestoringProvider value={restoring}>
          <MotionProvider>
            <AppProvider>
              <PhoneUpdateProvider>{desktop ? <DesktopProvider><Root /></DesktopProvider> : <Root />}</PhoneUpdateProvider>
            </AppProvider>
          </MotionProvider>
        </IsRestoringProvider>
      </StartupBoundary>
    </QueryClientProvider>
  )
}
