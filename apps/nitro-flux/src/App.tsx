import { Platform } from 'nitro-ui-core'
import {
  createBottomTabNavigator,
  createStackNavigator,
  NavigationContainer,
} from 'nitro-ui-navigation'
import homeIcon from './assets/icons/home.svg'
import libraryIcon from './assets/icons/library.svg'
import searchIcon from './assets/icons/search.svg'
import settingsIcon from './assets/icons/settings.svg'
import type { RootStackParamList } from './navigation'
import { BrowseScreen } from './screens/BrowseScreen'
import { CalendarScreen } from './screens/CalendarScreen'
import { CollectionScreen, CollectionsScreen } from './screens/CollectionsScreen'
import { HomeScreen } from './screens/HomeScreen'
import { LibrariesScreen } from './screens/LibrariesScreen'
import { OnboardingScreen } from './screens/OnboardingScreen'
import { PlayerScreen } from './screens/PlayerScreen'
import { RemoteScreen } from './screens/RemoteScreen'
import { SearchScreen } from './screens/SearchScreen'
import { SettingsPageScreen } from './screens/SettingsPageScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { StorageScreen } from './screens/StorageScreen'
import { TitleScreen } from './screens/TitleScreen'
import { WatchlistScreen } from './screens/WatchlistScreen'
import { AppProvider, useApp } from './state'

const Stack = createStackNavigator<RootStackParamList>()
const Tab = createBottomTabNavigator<{
  Home: undefined
  Libraries: undefined
  Search: undefined
  Settings: undefined
}>()

function Tabs() {
  return (
    <Tab.Navigator initialRouteName="Home">
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{
          title: 'Home',
          tabBarIcon: Platform.select({ ios: { sfSymbol: 'house' }, android: homeIcon }),
        }}
      />
      <Tab.Screen
        name="Libraries"
        component={LibrariesScreen}
        options={{
          title: 'Libraries',
          tabBarIcon: Platform.select({ ios: { sfSymbol: 'books.vertical' }, android: libraryIcon }),
        }}
      />
      <Tab.Screen
        name="Search"
        component={SearchScreen}
        options={{
          title: 'Search',
          tabBarIcon: Platform.select({ ios: { sfSymbol: 'magnifyingglass' }, android: searchIcon }),
        }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          title: 'Settings',
          tabBarIcon: Platform.select({ ios: { sfSymbol: 'gearshape' }, android: settingsIcon }),
        }}
      />
    </Tab.Navigator>
  )
}

function Root() {
  const { preferences } = useApp()
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName={preferences.onboardingCompleted ? 'Tabs' : 'Onboarding'}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="Onboarding" component={OnboardingScreen} />
        <Stack.Screen name="Tabs" component={Tabs} />
        <Stack.Screen name="Title" component={TitleScreen} />
        <Stack.Screen name="Player" component={PlayerScreen} />
        <Stack.Screen name="Watchlist" component={WatchlistScreen} />
        <Stack.Screen name="Collections" component={CollectionsScreen} />
        <Stack.Screen name="Collection" component={CollectionScreen} />
        <Stack.Screen name="Calendar" component={CalendarScreen} />
        <Stack.Screen name="Storage" component={StorageScreen} />
        <Stack.Screen name="Remote" component={RemoteScreen} />
        <Stack.Screen name="Browse" component={BrowseScreen} />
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
