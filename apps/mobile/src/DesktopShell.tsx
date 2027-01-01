import { DesktopHeaderContext } from '@/desktop-header'
import { AnimationCurve, View, useSafeAreaInsets, type ViewRef } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { FluxLogo } from '@/components/Brand'
import { Pressable } from '@/components/Pressable'
import { Icon } from '@/components/Icon'
import { Text } from '@/components/Text'
import { alphaColor, gradient, palettes, rgba, useColors } from '@/theme'
import { tv, useDesktopInteraction, useDesktopMenu, useRemoteKeys } from '@/desktop'
import { useViewSize } from '@/responsive'
import type { RootStackParamList, SettingsPage } from '@/navigation'
import { SettingsNavContext } from '@/settings-nav'
import { anchorOf, type MenuAnchor } from '@/components/FloatingMenu'
import { PlayUrlMenu } from '@/components/PlayUrlMenu'
import { DesktopOverlayHost } from '@/components/DesktopOverlay'
import { TabSwitcherContext, type AppTab } from '@/tab-context'
import { HomeScreen } from '@/screens/HomeScreen'
import { LibrariesScreen } from '@/screens/LibrariesScreen'
import { SearchScreen } from '@/screens/SearchScreen'
import { SettingsScreen } from '@/screens/SettingsScreen'
import { DownloadsScreen } from '@/screens/DownloadsScreen'
import { useApp } from '@/state'
import { directPlayerParams } from '@/direct-video'
import home from '@/assets/icons/home.svg'
import homeFilled from '@/assets/icons/home-filled.svg'
import library from '@/assets/icons/library.svg'
import libraryFilled from '@/assets/icons/library-filled.svg'
import search from '@/assets/icons/search.svg'
import searchFilled from '@/assets/icons/search-filled.svg'
import settings from '@/assets/icons/settings.svg'
import settingsFilled from '@/assets/icons/settings-filled.svg'
import collections from '@/assets/icons/collections.svg'
import history from '@/assets/icons/clock.svg'
import link from '@/assets/icons/link.svg'
import left from '@/assets/icons/chevron-left.svg'
import right from '@/assets/icons/chevron-right.svg'

export type Destination =
  | 'home'
  | 'libraries'
  | 'collections'
  | 'search'
  | 'history'
  | 'settings'
  | 'downloads'

const primaryDestinations = [
  ['home', 'Home', home, homeFilled],
  ['libraries', 'Library', library, libraryFilled],
  ['collections', 'Collections', collections, collections],
  ['history', 'History', history, history],
] as const

const titles: Record<Destination, string> = {
  home: 'Home',
  libraries: 'Library',
  collections: 'Collections',
  search: 'Search',
  history: 'History',
  settings: 'Settings',
  downloads: 'Downloads',
}

const DESKTOP_HEADER_HEIGHT = 60

type DesktopState = {
  page: Destination
  select: (page: Destination) => void
  back?: () => void
  forward?: () => void
}

const DesktopContext = createContext<DesktopState | null>(null)

export function DesktopProvider({ children }: { children: ReactNode }) {
  const [{ pages, index }, setHistory] = useState<{ pages: Destination[]; index: number }>({
    pages: ['home'],
    index: 0,
  })
  const page = pages[index]!
  const select = useCallback(
    (next: Destination) =>
      setHistory((current) => {
        if (current.pages[current.index] === next) return current
        const nextPages = [...current.pages.slice(0, current.index + 1), next].slice(-50)
        return { pages: nextPages, index: nextPages.length - 1 }
      }),
    [],
  )
  const back = index > 0 ? () => setHistory({ pages, index: index - 1 }) : undefined
  const forward =
    index < pages.length - 1 ? () => setHistory({ pages, index: index + 1 }) : undefined
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('general')
  const settingsNav = useMemo(
    () => ({
      page: settingsPage,
      select: (next: SettingsPage) => {
        setSettingsPage(next)
        select('settings')
      },
    }),
    [select, settingsPage],
  )
  return (
    <DesktopContext.Provider value={{ page, select, back, forward }}>
      <SettingsNavContext.Provider value={settingsNav}>{children}</SettingsNavContext.Provider>
    </DesktopContext.Provider>
  )
}

function HeaderNavItem({
  label,
  icon,
  activeIcon,
  active,
  compact,
  overlay,
  onPress,
}: {
  label: string
  icon: typeof home
  activeIcon: typeof home
  active: boolean
  compact: boolean
  overlay: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const [hovered, setHovered] = useState(false)
  const ref = useRef<ViewRef>(null)
  useDesktopInteraction(ref, {
    cursor: 'pointer',
    tooltip: compact ? label : undefined,
    onHoverChange: (next) => setHovered(next),
  })
  // Over hero artwork the header stays dark in both themes.
  const { hover, tonal, elevated } = overlay ? palettes.dark : colors
  const ink = overlay ? '#FFFFFF' : colors.ink
  const bg = active ? (hovered ? hover : tonal) : hovered ? (overlay ? hover : elevated) : 'transparent'
  const fg = active || hovered ? ink : alphaColor(ink, 0.82)

  return (
    <View ref={ref}>
      <Pressable
        onPress={onPress}
        hoverFill={false}
        enforceMinSize={false}
        pressScale={0.98}
        layout={{
          height: 34,
          width: compact ? 34 : undefined,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: compact ? 0 : 12,
          gap: compact ? 0 : 6,
        }}
        style={{
          cornerRadius: 999,
          background: bg,
        }}
      >
        <Icon source={active ? activeIcon : icon} size={18} color={fg} />
        {!compact ? (
          <Text weight="medium" fontSize={13} color={fg} numberOfLines={1}>
            {label}
          </Text>
        ) : null}
      </Pressable>
    </View>
  )
}

function HeaderIconButton({
  icon,
  tooltip,
  overlay = false,
  onPress,
}: {
  icon: typeof left
  tooltip: string
  overlay?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const [hovered, setHovered] = useState(false)
  const ref = useRef<ViewRef>(null)
  useDesktopInteraction(ref, {
    cursor: 'pointer',
    tooltip,
    onHoverChange: (next) => setHovered(next),
  })
  const ink = overlay ? '#FFFFFF' : colors.ink
  const hoverBg = overlay ? 'rgba(255,255,255,0.18)' : alphaColor(colors.ink, 0.08)

  return (
    <View ref={ref}>
      <Pressable
        onPress={onPress}
        hoverFill={false}
        enforceMinSize={false}
        pressScale={0.93}
        layout={{
          width: 32,
          height: 32,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        style={{
          cornerRadius: 10,
          background: hovered ? hoverBg : 'transparent',
        }}
      >
        <Icon source={icon} size={17} color={ink} />
      </Pressable>
    </View>
  )
}

export function DesktopFrame({
  children,
  detail = false,
  hero = false,
}: {
  children: ReactNode
  detail?: boolean
  hero?: boolean
}) {
  const { page, select, back, forward } = useContext(DesktopContext)!
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width } = useViewSize()
  // Only reserve space for traffic lights when content actually extends behind them (fullSizeContentView).
  const leftInset = insets.top > 0 ? 76 : 0
  const isHeroPage = detail ? hero : page === 'home'
  const backAction = useRef<(() => void) | undefined>(undefined)
  const [overlay, setOverlay] = useState(isHeroPage)
  const [title, setTitle] = useState(detail ? '' : titles[page])
  const contentFadeRef = useRef<ViewRef>(null)
  const urlTrigger = useRef<ViewRef>(null)
  const [urlAnchor, setUrlAnchor] = useState<MenuAnchor | null>(null)
  const brandRef = useRef<ViewRef>(null)

  useDesktopInteraction(brandRef, {
    cursor: 'pointer',
    tooltip: 'Flux Home',
  })

  useEffect(() => {
    if (!detail) setTitle(titles[page])
  }, [detail, page])

  useEffect(() => {
    if (!detail && page !== 'home') setOverlay(false)
  }, [detail, page])

  useLayoutEffect(() => {
    const node = contentFadeRef.current
    if (!node) return
    node.opacity = 0.85
    const anim = node.animate(0.14, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    anim.startAnimation()
    return () => anim.stopAnimation(true)
  }, [page])

  const choose = useCallback(
    (next: Destination) => {
      select(next)
      if (detail) navigation.popTo('Tabs')
    },
    [detail, navigation, select],
  )
  const menuSwitch = useCallback(
    (tab: AppTab) => {
      choose(tab)
    },
    [choose],
  )
  useDesktopMenu({ showTab: menuSwitch })

  const handleBack = detail
    ? () => {
        if (backAction.current) backAction.current()
        else navigation.goBack()
      }
    : back
  useRemoteKeys((key) => {
    if (key !== 'back' || !navigation.isFocused()) return false
    if (detail && backAction.current) backAction.current()
    else if (!detail && page !== 'home') select('home')
    // Android closes the screen, or the app on Home.
    else return false
    return true
  })
  const handleForward = detail ? undefined : forward
  const displayTitle = detail ? title : titles[page]
  const headerInk = overlay ? '#FFFFFF' : colors.ink

  return (
    <DesktopHeaderContext.Provider value={{ overlay, title, setOverlay, setTitle, backAction }}>
      <DesktopOverlayHost>
      <View layout={{ flex: 1, overflow: 'hidden' }} style={{ background: colors.canvas }}>
        <View ref={contentFadeRef} layout={{ flex: 1, minHeight: 0, paddingTop: isHeroPage ? 0 : DESKTOP_HEADER_HEIGHT }}>
          {children}
        </View>
        <View
          layout={{
            position: 'absolute', top: 0, left: 0, right: 0, height: DESKTOP_HEADER_HEIGHT,
            flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20,
          }}
          style={{ background: overlay ? gradient([rgba('#000000', 0.68), rgba('#000000', 0)]) : colors.canvas }}
        >
          <View layout={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', paddingLeft: leftInset, gap: 4 }}>
            {handleBack && !tv && <HeaderIconButton icon={left} tooltip="Back" overlay={overlay} onPress={handleBack} />}
            {handleForward && !tv && <HeaderIconButton icon={right} tooltip="Forward" overlay={overlay} onPress={handleForward} />}
            {detail ? (
              <Text weight="bold" fontSize={17} color={headerInk} numberOfLines={1} layout={{ flex: 1 }}>
                {displayTitle}
              </Text>
            ) : (
              <View ref={brandRef}>
                <Pressable onPress={() => choose('home')} enforceMinSize={false}>
                  <FluxLogo size={22} showText={width >= 1020} color={headerInk} />
                </Pressable>
              </View>
            )}
          </View>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            {primaryDestinations.map(([key, label, icon, activeIcon]) => (
              <HeaderNavItem
                key={key}
                label={label}
                icon={icon}
                activeIcon={activeIcon}
                active={!detail && key === page}
                overlay={overlay}
                compact={width < 900}
                onPress={() => choose(key)}
              />
            ))}
          </View>
          <View layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
            {!detail && page === 'home' && !tv ? (
              <View ref={urlTrigger}>
                <HeaderNavItem
                  label="Play from URL"
                  icon={link}
                  activeIcon={link}
                  active={urlAnchor !== null}
                  overlay={overlay}
                  compact
                  onPress={() => setUrlAnchor(anchorOf(urlTrigger.current))}
                />
              </View>
            ) : null}
            <HeaderNavItem
              label="Search"
              icon={search}
              activeIcon={searchFilled}
              active={!detail && page === 'search'}
              overlay={overlay}
              compact
              onPress={() => choose('search')}
            />
            <HeaderNavItem
              label="Settings"
              icon={settings}
              activeIcon={settingsFilled}
              active={!detail && page === 'settings'}
              overlay={overlay}
              compact
              onPress={() => choose('settings')}
            />
          </View>
        </View>
      </View>
      {urlAnchor ? <PlayUrlMenu anchor={urlAnchor} onClose={() => setUrlAnchor(null)} /> : null}
      </DesktopOverlayHost>
    </DesktopHeaderContext.Provider>
  )
}

export function DesktopTabs() {
  const { page, select } = useContext(DesktopContext)!
  const { pendingVideoUrl, clearPendingVideoUrl } = useApp()
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  useEffect(() => {
    if (!pendingVideoUrl) return
    clearPendingVideoUrl()
    navigation.push('Player', directPlayerParams(pendingVideoUrl))
  }, [pendingVideoUrl, clearPendingVideoUrl, navigation])

  const activeTab: AppTab =
    page === 'home' || page === 'settings' || page === 'search' ? page : 'libraries'
  const showTab = useCallback(
    (tab: AppTab) => {
      select(tab)
    },
    [select],
  )

  return (
    <DesktopFrame>
      <TabSwitcherContext.Provider value={{ activeTab, showTab }}>
        {page === 'home' ? (
          <HomeScreen />
        ) : page === 'settings' ? (
          <SettingsScreen />
        ) : page === 'search' ? (
          <SearchScreen />
        ) : page === 'downloads' ? (
          <DownloadsScreen onBack={() => select('settings')} />
        ) : page === 'collections' ? (
          <LibrariesScreen key="collections" initialTab="collections" mode="collections" />
        ) : page === 'history' ? (
          <LibrariesScreen key="history" initialTab="history" mode="history" />
        ) : (
          <LibrariesScreen key="libraries" initialTab="all" mode="library" />
        )}
      </TabSwitcherContext.Provider>
    </DesktopFrame>
  )
}
