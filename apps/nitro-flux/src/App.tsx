import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import type { RootStackParamList } from './navigation'
import { BrowseScreen } from './screens/BrowseScreen'
import { CalendarScreen } from './screens/CalendarScreen'
import { CollectionScreen, CollectionsScreen } from './screens/CollectionsScreen'
import { CustomCollectionScreen } from './screens/CustomCollectionScreen'
import { LibraryRecoveryScreen } from './screens/LibraryRecoveryScreen'
import { OnlineListScreen } from './screens/OnlineListScreen'
import { OnboardingScreen } from './screens/OnboardingScreen'
import { PlayerScreen } from './screens/PlayerScreen'
import { RemotePlayerScreen } from './screens/RemotePlayerScreen'
import { RemoteScreen } from './screens/RemoteScreen'
import { ServerConnectScreen } from './screens/ServerConnectScreen'
import { SettingsPageScreen } from './screens/SettingsPageScreen'
import { StorageScreen } from './screens/StorageScreen'
import { TabsScreen } from './screens/TabsScreen'
import { TitleScreen } from './screens/TitleScreen'
import { WatchlistScreen } from './screens/WatchlistScreen'
import { AppProvider, useApp } from './state'

const Stack = createStackNavigator<RootStackParamList>()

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
        <Stack.Screen name="Title" component={TitleScreen} />
        <Stack.Screen name="Player" component={PlayerScreen} />
        <Stack.Screen name="RemotePlayer" component={RemotePlayerScreen} />
        <Stack.Screen name="Watchlist" component={WatchlistScreen} />
        <Stack.Screen name="Collections" component={CollectionsScreen} />
        <Stack.Screen name="Collection" component={CollectionScreen} />
        <Stack.Screen name="CustomCollection" component={CustomCollectionScreen} />
        <Stack.Screen name="Calendar" component={CalendarScreen} />
        <Stack.Screen name="Storage" component={StorageScreen} />
        <Stack.Screen name="Remote" component={RemoteScreen} />
        <Stack.Screen name="LibraryRecovery" component={LibraryRecoveryScreen} />
        <Stack.Screen name="ServerConnect" component={ServerConnectScreen} />
        <Stack.Screen name="Browse" component={BrowseScreen} />
        <Stack.Screen name="OnlineList" component={OnlineListScreen} />
        <Stack.Screen name="SettingsPage" component={SettingsPageScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  )
}
