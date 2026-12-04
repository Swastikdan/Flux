import { AnimationCurve, Keyboard, View, useSafeAreaInsets, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useRef, useState } from 'react'
import homeFilledIcon from '../assets/icons/home-filled.svg'
import homeIcon from '../assets/icons/home.svg'
import libraryIcon from '../assets/icons/library.svg'
import searchIcon from '../assets/icons/search.svg'
import settingsIcon from '../assets/icons/settings.svg'
import { Icon } from '../components/Icon'
import { Pressable } from '../components/Pressable'
import { Text } from '../components/Text'
import { useApp } from '../state'
import { TabSwitcherContext, type AppTab } from '../tab-context'
import { useColors } from '../theme'
import { HomeScreen } from './HomeScreen'
import { LibrariesScreen } from './LibrariesScreen'
import { SearchScreen } from './SearchScreen'
import { SettingsScreen } from './SettingsScreen'

type Tab = AppTab

const tabs: { key: Tab; title: string; icon: typeof homeIcon }[] = [
  { key: 'home', title: 'Home', icon: homeIcon },
  { key: 'libraries', title: 'Libraries', icon: libraryIcon },
  { key: 'search', title: 'Search', icon: searchIcon },
  { key: 'settings', title: 'Settings', icon: settingsIcon },
]

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

function screenFor(tab: Tab) {
  if (tab === 'home') return <HomeScreen />
  if (tab === 'libraries') return <LibrariesScreen />
  if (tab === 'search') return <SearchScreen />
  return <SettingsScreen />
}

/** The four primary tabs with the same custom bar as the mobile app. */
export function TabsScreen() {
  const [tab, setTab] = useState<Tab>('home')
  const [shown, setShown] = useState<Tab>('home')
  const [loaded, setLoaded] = useState<Tab[]>(['home'])
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { hidden } = useApp()
  const bottom = Math.max(insets.bottom, 8)
  const screens = useRef<Partial<Record<Tab, ViewRef | null>>>({})
  const visibleTab = useRef<Tab>('home')
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showTab = (next: Tab) => {
    void Keyboard.dismiss().catch(() => {})
    setLoaded((current) => current.includes(next) ? current : [...current, next])
    setTab(next)
  }

  useEffect(() => {
    const from = visibleTab.current
    if (from === tab) return
    if (transitionTimer.current) clearTimeout(transitionTimer.current)
    const fromView = screens.current[from]
    const toView = screens.current[tab]
    visibleTab.current = tab
    if (!toView) {
      setShown(tab)
      return
    }
    const direction = tabs.findIndex((entry) => entry.key === tab) > tabs.findIndex((entry) => entry.key === from) ? 1 : -1
    toView.opacity = 0
    toView.setTranslation(direction * 12, 0, 0)
    if (fromView) {
      fromView.animate(0.14, AnimationCurve.EaseOut, () => {
        fromView.opacity = 0
        fromView.setTranslation(0, 0, 0)
      }).startAnimation()
    }
    toView.animate(0.18, AnimationCurve.EaseOut, () => {
      toView.opacity = 1
      toView.setTranslation(0, 0, 0)
    }).startAnimation()
    transitionTimer.current = setTimeout(() => {
      setShown(tab)
      transitionTimer.current = null
    }, 190)
  }, [tab])

  useEffect(() => {
    return () => {
      if (transitionTimer.current) clearTimeout(transitionTimer.current)
    }
  }, [])

  return (
    <TabSwitcherContext.Provider value={{ showTab }}>
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <View layout={{ flex: 1 }}>
        {loaded.map((key) => (
          <View
            key={key}
            ref={(value) => { screens.current[key] = value }}
            layout={fill}
            style={{ background: colors.canvas, opacity: key === shown ? 1 : 0 }}
            isUserInteractionEnabled={key === tab}
          >
            {screenFor(key)}
          </View>
        ))}
      </View>
      <View
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-around',
          paddingTop: 4,
          paddingHorizontal: 12,
          height: 68 + bottom,
          paddingBottom: bottom,
        }}
        style={{ background: colors.canvas }}
      >
        {tabs.map((entry) => {
          const active = tab === entry.key
          return (
            <Pressable
              key={entry.key}
              onPress={() => showTab(entry.key)}
              layout={{ flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 3 }}
            >
              <View layout={{ width: 64, height: 32, alignItems: 'center', justifyContent: 'center' }} style={{ opacity: active ? 1 : 0.6 }}>
                <Icon source={active && entry.key === 'home' ? homeFilledIcon : entry.icon} size={24} color={colors.ink} />
                {entry.key === 'settings' && hidden.length ? (
                  <View
                    layout={{ position: 'absolute', top: 1, right: 17, width: 7, height: 7 }}
                    style={{ background: colors.amber, cornerRadius: 999 }}
                  />
                ) : null}
              </View>
              <Text
                weight={active ? 'medium' : 'regular'}
                fontSize={11}
                numberOfLines={1}
                color={active ? colors.ink : colors.muted}
              >
                {entry.title}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
    </TabSwitcherContext.Provider>
  )
}
