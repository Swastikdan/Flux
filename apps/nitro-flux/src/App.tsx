import { MovyProvider } from '@/movy/provider'
import { DownloadTitleScreen } from '@/screens/MovyScreen'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import type { RootStackParamList } from '@/navigation'
import { withPageEnter } from '@/components/PageTransition'
import { BrowseScreen } from '@/screens/BrowseScreen'
import { CalendarScreen } from '@/screens/CalendarScreen'
import { CollectionScreen, CollectionsScreen } from '@/screens/CollectionsScreen'
import { CustomCollectionScreen } from '@/screens/CustomCollectionScreen'
import { LibraryRecoveryScreen } from '@/screens/LibraryRecoveryScreen'
import { IdentifyTitleScreen } from '@/screens/IdentifyTitleScreen'
import { OnlineListScreen } from '@/screens/OnlineListScreen'
import { OnboardingScreen } from '@/screens/OnboardingScreen'
import { PlayerScreen } from '@/screens/PlayerScreen'
import { RemotePlayerScreen } from '@/screens/RemotePlayerScreen'
import { ServerConnectScreen } from '@/screens/ServerConnectScreen'
import { SettingsPageScreen } from '@/screens/SettingsPageScreen'
import { StorageScreen } from '@/screens/StorageScreen'
import { TabsScreen } from '@/screens/TabsScreen'
import { TitleScreen } from '@/screens/TitleScreen'
import { WatchlistScreen } from '@/screens/WatchlistScreen'
import { AppProvider, useApp } from '@/state'

const Stack = createStackNavigator<RootStackParamList>()

const PushedDownloadTitleScreen = withPageEnter(DownloadTitleScreen)
const PushedTitleScreen = withPageEnter(TitleScreen)
const PushedWatchlistScreen = withPageEnter(WatchlistScreen)
const PushedCollectionsScreen = withPageEnter(CollectionsScreen)
const PushedCollectionScreen = withPageEnter(CollectionScreen)
const PushedCustomCollectionScreen = withPageEnter(CustomCollectionScreen)
const PushedCalendarScreen = withPageEnter(CalendarScreen)
const PushedStorageScreen = withPageEnter(StorageScreen)
const PushedLibraryRecoveryScreen = withPageEnter(LibraryRecoveryScreen)
const PushedIdentifyTitleScreen = withPageEnter(IdentifyTitleScreen)
const PushedServerConnectScreen = withPageEnter(ServerConnectScreen)
const PushedBrowseScreen = withPageEnter(BrowseScreen)
const PushedOnlineListScreen = withPageEnter(OnlineListScreen)
const PushedSettingsPageScreen = withPageEnter(SettingsPageScreen)

function Root() {
  const { preferences } = useApp()
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={preferences.onboardingCompleted ? 'Tabs' : 'Onboarding'}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="Onboarding" component={OnboardingScreen} />
        <Stack.Screen name="Tabs" component={TabsScreen} />
        <Stack.Screen name="DownloadTitle" component={PushedDownloadTitleScreen} />
        <Stack.Screen name="Title" component={PushedTitleScreen} />
        <Stack.Screen name="Player" component={PlayerScreen} />
        <Stack.Screen name="RemotePlayer" component={RemotePlayerScreen} />
        <Stack.Screen name="Watchlist" component={PushedWatchlistScreen} />
        <Stack.Screen name="Collections" component={PushedCollectionsScreen} />
        <Stack.Screen name="Collection" component={PushedCollectionScreen} />
        <Stack.Screen name="CustomCollection" component={PushedCustomCollectionScreen} />
        <Stack.Screen name="Calendar" component={PushedCalendarScreen} />
        <Stack.Screen name="Storage" component={PushedStorageScreen} />
        <Stack.Screen name="LibraryRecovery" component={PushedLibraryRecoveryScreen} />
        <Stack.Screen name="IdentifyTitle" component={PushedIdentifyTitleScreen} />
        <Stack.Screen name="ServerConnect" component={PushedServerConnectScreen} />
        <Stack.Screen name="Browse" component={PushedBrowseScreen} />
        <Stack.Screen name="OnlineList" component={PushedOnlineListScreen} />
        <Stack.Screen name="SettingsPage" component={PushedSettingsPageScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export function App() {
  return (
    <AppProvider>
      <MovyProvider><Root /></MovyProvider>
    </AppProvider>
  )
}
