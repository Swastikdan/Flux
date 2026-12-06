import { AnimationCurve, Keyboard, View, useRootContext, useSafeAreaInsets, type Animator, type ViewRef } from 'nitro-ui-renderer'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { triggerHaptic } from '@/haptics'
import { SheetDockContext } from '@/sheet-dock'
import { TabSwitcherContext, type AppTab } from '@/tab-context'
import { alphaColor, useColors, useGlass } from '@/theme'
import { HomeScreen } from '@/screens/HomeScreen'
import { LibrariesScreen } from '@/screens/LibrariesScreen'
import { SearchScreen } from '@/screens/SearchScreen'
import { SettingsScreen } from '@/screens/SettingsScreen'

type Tab = AppTab

const tabs: { key: Tab; icon: typeof homeIcon; activeIcon: typeof homeIcon }[] = [
  { key: 'home', icon: homeIcon, activeIcon: homeFilledIcon },
  { key: 'libraries', icon: libraryIcon, activeIcon: libraryFilledIcon },
  { key: 'search', icon: searchIcon, activeIcon: searchFilledIcon },
  { key: 'settings', icon: settingsIcon, activeIcon: settingsFilledIcon },
]

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }
const tabBarPadding = 5
const tabBarHeight = 62
const dockMargin = 18

function screenFor(tab: Tab) {
  if (tab === 'home') return <HomeScreen />
  if (tab === 'libraries') return <LibrariesScreen />
  if (tab === 'search') return <SearchScreen />
  return <SettingsScreen />
}

/** The four primary tabs with full-span touch targets and crisp active pill feedback. */
export function TabsScreen() {
  const focused = useShimmerScreenFocus()
  const [tab, setTab] = useState<Tab>('home')
  const [loaded, setLoaded] = useState<Tab[]>(['home'])
  const [openSheets, setOpenSheets] = useState(0)
  const pages = useRef<Partial<Record<Tab, ViewRef>>>({})
  const trackRef = useRef<ViewRef>(null)
  const dock = useRef<ViewRef>(null)
  const pill = useRef<ViewRef>(null)
  const animators = useRef<Partial<Record<Tab, Animator>>>({})
  const pillAnimator = useRef<Animator | null>(null)
  const dockAnimator = useRef<Animator | null>(null)
  const step = useRef(0)
  const colors = useColors()
  const glass = useGlass()
  const controller = useRootContext()
  const insets = useSafeAreaInsets()
  const bottom = Math.max(insets.bottom, 12)
  const activeIndex = tabs.findIndex((entry) => entry.key === tab)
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

  // A sheet belongs to the screen, but the dock is drawn above every screen.
  // Fade the dock while staying inside window bounds so Android's VisibleImageView
  // retains loaded tab icons instead of dropping and re-decoding them on close.
  useLayoutEffect(() => {
    const node = dock.current
    if (!node) return
    dockAnimator.current?.stopAnimation(true)
    const hidden = openSheets > 0
    node.isUserInteractionEnabled = !hidden
    const animator = node.animate(hidden ? 0.14 : 0.16, AnimationCurve.EaseOut, () => {
      node.setTranslation(0, hidden ? 10 : 0, 0)
      node.opacity = hidden ? 0 : 1
    })
    dockAnimator.current = animator
    animator.startAnimation()
    return () => animator.stopAnimation(true)
  }, [openSheets])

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

  useLayoutEffect(() => {
    const node = pill.current
    const slot = node?.parent
    if (!node || !slot) return

    let width = controller.view.getFrame().width
    const trackWidth = () => {
      const measured = trackRef.current?.getFrame().width ?? 0
      return measured > 0 ? measured : Math.max(0, width - dockMargin * 2 - tabBarPadding * 2)
    }
    const offset = () => activeIndex * trackWidth() / tabs.length
    // Read the visible position before stopping so a quick tap can redirect the slide.
    const pillFrame = node.getFrameInWindow()
    const slotFrame = slot.getFrameInWindow()
    const current = pillFrame.x + (pillFrame.width - slotFrame.width) / 2 - slotFrame.x
    pillAnimator.current?.stopAnimation(true)
    pillAnimator.current = null
    const target = offset()
    if (trackWidth() > 0 && Math.abs(current - target) > 0.5) {
      node.setTranslation(current, 0, 0)
      const animator = node.animate(0.2, AnimationCurve.EaseInOut, () => {
        node.setTranslation(target, 0, 0)
      })
      pillAnimator.current = animator
      animator.startAnimation()
    } else {
      node.setTranslation(target, 0, 0)
    }

    const subscription = controller.addOnSizeChangedListener((size) => {
      if (size.width === width) return
      width = size.width
      pillAnimator.current?.stopAnimation(true)
      pillAnimator.current = null
      node.setTranslation(offset(), 0, 0)
    })
    return () => subscription.remove()
  }, [activeIndex, controller])

  useEffect(() => () => {
    for (const animator of Object.values(animators.current)) {
      animator?.stopAnimation(true)
    }
    pillAnimator.current?.stopAnimation(true)
    dockAnimator.current?.stopAnimation(true)
    animators.current = {}
    pillAnimator.current = null
    dockAnimator.current = null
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
      <View
        ref={dock}
        layout={{
          position: 'absolute',
          left: dockMargin,
          right: dockMargin,
          bottom,
          height: tabBarHeight,
          padding: tabBarPadding,
          borderWidth: 0.75,
        }}
        style={{
          background: colors.surface,
          borderColor: colors.line,
          cornerRadius: 999,
          boxShadow: glass.dockShadow,
        }}
      >
        <View ref={trackRef} layout={{ flex: 1, flexDirection: 'row', alignItems: 'stretch' }}>
          <View
            layout={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '25%', alignItems: 'center', justifyContent: 'center' }}
            isUserInteractionEnabled={false}
          >
            <View
              ref={pill}
              layout={{ width: '100%', height: '100%' }}
              style={{ background: alphaColor(colors.ink, 0.12), cornerRadius: 999 }}
            />
          </View>
          {tabs.map((entry) => {
            const active = tab === entry.key
            return (
              <Pressable
                key={entry.key}
                onPress={() => showTab(entry.key)}
                pressScale={0.94}
                pressOpacity={0.76}
                layout={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon
                  source={active ? entry.activeIcon : entry.icon}
                  size={25}
                  color={active ? colors.ink : alphaColor(colors.ink, 0.7)}
                />
              </Pressable>
            )
          })}
        </View>
      </View>
    </View>
    </TabSwitcherContext.Provider>
    </SheetDockContext.Provider>
  )
}
