import { AnimationCurve, Keyboard, View, useSafeAreaInsets, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import homeFilledIcon from '@/assets/icons/home-filled.svg'
import homeIcon from '@/assets/icons/home.svg'
import libraryFilledIcon from '@/assets/icons/library-filled.svg'
import libraryIcon from '@/assets/icons/library.svg'
import searchFilledIcon from '@/assets/icons/search-filled.svg'
import searchIcon from '@/assets/icons/search.svg'
import settingsFilledIcon from '@/assets/icons/settings-filled.svg'
import settingsIcon from '@/assets/icons/settings.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { ShimmerVisibility, useShimmerScreenFocus } from '@/components/Shimmer'
import { Text } from '@/components/Text'
import { triggerHaptic } from '@/haptics'
import { SheetDockContext } from '@/sheet-dock'
import { TabSwitcherContext, type AppTab } from '@/tab-context'
import { alphaColor, useColors, useGlass } from '@/theme'
import { HomeScreen } from '@/screens/HomeScreen'
import { LibrariesScreen } from '@/screens/LibrariesScreen'
import { SearchScreen } from '@/screens/SearchScreen'
import { SettingsScreen } from '@/screens/SettingsScreen'

type Tab = AppTab

const tabs: { key: Tab; label: string; labelWidth: number; icon: typeof homeIcon; activeIcon: typeof homeIcon }[] = [
  { key: 'home', label: 'Home', labelWidth: 46, icon: homeIcon, activeIcon: homeFilledIcon },
  { key: 'libraries', label: 'Library', labelWidth: 54, icon: libraryIcon, activeIcon: libraryFilledIcon },
  { key: 'search', label: 'Search', labelWidth: 54, icon: searchIcon, activeIcon: searchFilledIcon },
  { key: 'settings', label: 'Settings', labelWidth: 64, icon: settingsIcon, activeIcon: settingsFilledIcon },
]

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const dockMargin = 16
const tabBarHeight = 60
const tabBarPadding = 6
const TAB_PILL_TRANSITION_MS = 230

function initialTabWeights(active: Tab): Record<Tab, number> {
  return {
    home: active === 'home' ? 1 : 0,
    libraries: active === 'libraries' ? 1 : 0,
    search: active === 'search' ? 1 : 0,
    settings: active === 'settings' ? 1 : 0,
  }
}

const BottomTabDock = memo(function BottomTabDock({
  activeTab,
  hidden,
  bottomInset,
  onSelect,
}: {
  activeTab: Tab
  hidden: boolean
  bottomInset: number
  onSelect: (tab: Tab) => void
}) {
  const colors = useColors()
  const glass = useGlass()
  const dockRef = useRef<ViewRef>(null)
  const dockAnimatorRef = useRef<Animator | null>(null)
  const [weights, setWeights] = useState<Record<Tab, number>>(() => initialTabWeights(activeTab))
  const weightsRef = useRef(weights)
  weightsRef.current = weights

  // A sheet belongs to the screen, but the dock is drawn above every screen.
  // Fade the dock while staying inside window bounds so Android's VisibleImageView
  // retains loaded tab icons instead of dropping and re-decoding them on close.
  useLayoutEffect(() => {
    const node = dockRef.current
    if (!node) return
    dockAnimatorRef.current?.stopAnimation(true)
    node.isUserInteractionEnabled = !hidden
    const animator = node.animate(hidden ? 0.14 : 0.16, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, hidden ? 10 : 0, 0)
      node.opacity = hidden ? 0 : 1
    })
    dockAnimatorRef.current = animator
    animator.startAnimation()
    return () => animator.stopAnimation(true)
  }, [hidden])

  useEffect(() => {
    const start = { ...weightsRef.current }
    const target = initialTabWeights(activeTab)
    const needsAnimation = tabs.some((entry) => Math.abs(start[entry.key] - target[entry.key]) > 0.005)
    if (!needsAnimation) return

    let frame = 0
    let cancelled = false
    const startedAt = Date.now()
    const tick = () => {
      if (cancelled) return
      const elapsed = Date.now() - startedAt
      const raw = Math.min(1, elapsed / TAB_PILL_TRANSITION_MS)
      const eased = 1 - Math.pow(1 - raw, 3)
      const next: Record<Tab, number> = {
        home: start.home + (target.home - start.home) * eased,
        libraries: start.libraries + (target.libraries - start.libraries) * eased,
        search: start.search + (target.search - start.search) * eased,
        settings: start.settings + (target.settings - start.settings) * eased,
      }
      weightsRef.current = next
      setWeights(next)
      if (raw < 1) {
        frame = requestAnimationFrame(tick)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      if (frame) cancelAnimationFrame(frame)
    }
  }, [activeTab])

  useEffect(() => () => {
    dockAnimatorRef.current?.stopAnimation(true)
    dockAnimatorRef.current = null
  }, [])

  return (
    <View
      ref={dockRef}
      layout={{
        position: 'absolute',
        left: dockMargin,
        right: dockMargin,
        bottom: Math.max(bottomInset, 12),
        height: tabBarHeight,
        padding: tabBarPadding,
        borderWidth: 0.75,
        justifyContent: 'center',
      }}
      style={{
        background: colors.surface,
        borderColor: colors.line,
        cornerRadius: 999,
        boxShadow: glass.dockShadow,
      }}
    >
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        {tabs.map((entry) => {
          const active = activeTab === entry.key
          const p = weights[entry.key]
          const labelOpacity = p <= 0.1 ? 0 : Math.min(1, (p - 0.1) / 0.9)
          const pillFill = p > 0.02 ? alphaColor(colors.brand, p) : undefined
          return (
            <Pressable
              key={entry.key}
              onPress={() => onSelect(entry.key)}
              pressScale={0.94}
              pressOpacity={0.85}
              layout={{
                height: 48,
                flexGrow: 1 + 0.55 * p,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View
                layout={{
                  height: 48,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: Math.round(12 + 5 * p),
                }}
                style={{
                  background: pillFill,
                  cornerRadius: 999,
                }}
              >
                <Icon
                  source={active ? entry.activeIcon : entry.icon}
                  size={21}
                  color={p > 0.48 ? colors.onBrand : colors.muted}
                />
                <View
                  layout={{
                    width: Math.round(entry.labelWidth * p),
                    marginLeft: Math.round(7 * p),
                    overflow: 'hidden',
                    justifyContent: 'center',
                  }}
                  style={{ opacity: labelOpacity }}
                >
                  <View layout={{ width: entry.labelWidth, justifyContent: 'center' }}>
                    <Text
                      weight="bold"
                      fontSize={13.5}
                      lineHeight={18}
                      color={colors.onBrand}
                      numberOfLines={1}
                    >
                      {entry.label}
                    </Text>
                  </View>
                </View>
              </View>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
})

function screenFor(tab: Tab) {
  if (tab === 'home') return <HomeScreen />
  if (tab === 'libraries') return <LibrariesScreen />
  if (tab === 'search') return <SearchScreen />
  return <SettingsScreen />
}

/** The four primary tabs with expanding active icon+label pill transitions. */
export function TabsScreen() {
  const focused = useShimmerScreenFocus()
  const [tab, setTab] = useState<Tab>('home')
  const [loaded, setLoaded] = useState<Tab[]>(['home'])
  const [openSheets, setOpenSheets] = useState(0)
  const pages = useRef<Partial<Record<Tab, ViewRef>>>({})
  const animators = useRef<Partial<Record<Tab, Animator>>>({})
  const step = useRef(0)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const showTab = useCallback((next: Tab) => {
    setTab((currentTab) => {
      if (next === currentTab) return currentTab
      triggerHaptic('selection')
      void Keyboard.dismiss().catch(() => {})
      const order = tabs.map((entry) => entry.key)
      step.current = order.indexOf(next) > order.indexOf(currentTab) ? 1 : -1
      setLoaded((current) => current.includes(next) ? current : [...current, next])
      return next
    })
  }, [])

  const registerSheet = useCallback(() => {
    setOpenSheets((count) => count + 1)
    return () => setOpenSheets((count) => Math.max(0, count - 1))
  }, [])
  const sheetDock = useMemo(() => ({ registerSheet }), [registerSheet])

  // Sibling tabs shift a little toward the tapped side while they fade in, cancelling any in-flight tab transition.
  useLayoutEffect(() => {
    for (const key of loaded) {
      animators.current[key]?.stopAnimation(true)
      animators.current[key] = undefined
      if (key !== tab && pages.current[key]) {
        pages.current[key].opacity = 0
        pages.current[key].setTranslation(0, 0, 0)
      }
    }
    const node = pages.current[tab]
    if (node) {
      if (step.current === 0) {
        node.setTranslation(0, 0, 0)
        node.opacity = 1
      } else {
        node.setTranslation(step.current * 14, 0, 0)
        node.opacity = 0
        const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
          node.setTranslation(0, 0, 0)
          node.opacity = 1
        })
        animators.current[tab] = animator
        animator.startAnimation()
        step.current = 0
      }
    }
  }, [tab, loaded])

  useEffect(() => () => {
    for (const animator of Object.values(animators.current)) {
      animator?.stopAnimation(true)
    }
    animators.current = {}
  }, [])

  const contextValue = useMemo(() => ({ activeTab: tab, showTab }), [tab, showTab])

  return (
    <SheetDockContext.Provider value={sheetDock}>
    <TabSwitcherContext.Provider value={contextValue}>
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <View layout={{ flex: 1 }}>
        {loaded.map((key) => (
          <View
            key={key}
            ref={(node: ViewRef | null) => {
              if (node) pages.current[key] = node
            }}
            layout={fill}
            style={{ background: colors.canvas }}
            isUserInteractionEnabled={key === tab}
          >
            <ShimmerVisibility.Provider value={focused && key === tab}>
              {screenFor(key)}
            </ShimmerVisibility.Provider>
          </View>
        ))}
      </View>
      <BottomTabDock
        activeTab={tab}
        hidden={openSheets > 0}
        bottomInset={insets.bottom}
        onSelect={showTab}
      />
    </View>
    </TabSwitcherContext.Provider>
    </SheetDockContext.Provider>
  )
}
