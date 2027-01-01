import { desktop } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { useDesktopInteraction } from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets, type ViewRef } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import chevronDown from '@/assets/icons/chevron-down.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import { alphaColor, useColors } from '@/theme'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'

/** Inside the desktop sidebar the shared rows draw as plain navigation items. */
export const SettingsSidebar = createContext(false)

/** Width of the settings sidebar beside the current page, or 0 when the page fills the screen. */
export const SettingsSplit = createContext(0)

const PANE_MAX_WIDTH = 960

/** A titled block of settings. */
export function SettingsSection({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <View layout={{ gap: desktop ? 8 : metrics.sectionGap }}>
      <View
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: desktop ? 26 : undefined,
        }}
      >
        <SettingsSectionLabel>{title}</SettingsSectionLabel>
        {action}
      </View>
      {children}
    </View>
  )
}

/** The scrolling body of a settings page. */
export function SettingsScroll({
  top = 0,
  bottom = 28,
  gap,
  grow = false,
  children,
}: {
  top?: number
  bottom?: number
  gap?: number
  grow?: boolean
  children: ReactNode
}) {
  const insets = useSafeAreaInsets()
  const split = useContext(SettingsSplit)
  return (
    <ScrollView
      layout={{ flex: 1 }}
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={desktop}
    >
      <ScrollViewContent
        layout={{
          paddingHorizontal: desktop ? 32 : metrics.gutter,
          paddingTop: top,
          paddingBottom: insets.bottom + bottom,
          flexGrow: grow ? 1 : undefined,
        }}
      >
        <View layout={{ width: '100%', maxWidth: split ? PANE_MAX_WIDTH : undefined, gap: gap ?? (split ? 22 : metrics.sectionGap), flexGrow: grow ? 1 : undefined }}>
          {children}
        </View>
      </ScrollViewContent>
    </ScrollView>
  )
}

export function SettingsSectionLabel({ children }: { children: string }) {
  const colors = useColors()
  const sidebar = useContext(SettingsSidebar)
  return (
    <Text
      weight="medium"
      fontSize={desktop ? 12.5 : 13}
      color={colors.muted}
      layout={{ marginTop: sidebar ? 10 : desktop ? 0 : 14, marginLeft: sidebar ? 10 : 2 }}
    >
      {children}
    </Text>
  )
}

/**
 * Grouped settings container: transparent background with small gaps so the
 * canvas background separates rows, while outer corners clip to 20dp and inner
 * row edges keep subtle 6dp roundness.
 */
export function SettingsGroup({ children }: { children: ReactNode }) {
  const colors = useColors()
  if (useContext(SettingsSidebar)) return <View layout={{ gap: 1 }}>{children}</View>
  return (
    <View
      layout={{ overflow: 'hidden', gap: desktop ? 1 : metrics.groupGap }}
      style={{
        // On desktop the gap shows through as a divider inside one card.
        background: desktop ? colors.tonal : undefined,
        cornerRadius: desktop ? 12 : metrics.groupRadius,
      }}
    >
      {children}
    </View>
  )
}

export type SettingsRowProps = {
  title: string
  subtitle?: string
  value?: string
  icon?: ImageLoader
  onPress?: () => void
  right?: ReactNode
  selected?: boolean
  navigation?: boolean
  /** Opens a list of choices, so desktop draws the value as a dropdown button. */
  menu?: boolean
  danger?: boolean
  surface?: string
  last?: boolean
  divider?: boolean
  children?: ReactNode
}

function SidebarRow({ title, value, icon, selected, onPress }: SettingsRowProps) {
  const colors = useColors()
  const ref = useRef<ViewRef>(null)
  const [hovered, setHovered] = useState(false)
  const empty = useRef<ViewRef>(null)
  useDesktopInteraction(desktop ? ref : empty, { onHoverChange: setHovered })
  return (
    <View ref={ref}>
      <Pressable
        onPress={onPress}
        enforceMinSize={false}
        pressScale={1}
        layout={{
          height: desktop ? 32 : 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: desktop ? 10 : 12,
          paddingHorizontal: desktop ? 10 : 14,
        }}
        style={{
          background: selected
            ? alphaColor(colors.ink, 0.12)
            : hovered
              ? alphaColor(colors.ink, 0.06)
              : 'transparent',
          cornerRadius: desktop ? 8 : 12,
        }}
      >
        {icon ? <Icon source={icon} size={desktop ? 16 : 19} color={selected ? colors.ink : colors.muted} /> : null}
        <Text weight="medium" fontSize={desktop ? 13 : 15} color={colors.ink} numberOfLines={1} layout={{ flex: 1 }}>
          {title}
        </Text>
        {value ? (
          <Text fontSize={desktop ? 11 : 12} color={colors.muted} numberOfLines={1} layout={{ maxWidth: '45%' }}>
            {value}
          </Text>
        ) : null}
      </Pressable>
    </View>
  )
}

export function SettingsRow(props: SettingsRowProps) {
  return useContext(SettingsSidebar) ? <SidebarRow {...props} /> : <CardRow {...props} />
}

function CardRow({
  title,
  subtitle,
  value,
  icon,
  onPress,
  right,
  selected,
  navigation = false,
  menu = false,
  danger = false,
  surface,
  last: _last = false,
  divider: _divider = true,
  children,
}: SettingsRowProps) {
  const colors = useColors()
  const ref = useRef<ViewRef>(null)
  const empty = useRef<ViewRef>(null)
  const [hovered, setHovered] = useState(false)
  const hoverable = desktop && Boolean(onPress)
  useDesktopInteraction(hoverable ? ref : empty, { onHoverChange: setHovered })
  const dropdown = desktop && menu && value !== undefined
  return (
    <View ref={ref}>
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      pressScale={desktop ? 1 : 0.99}
      layout={{
        minHeight: desktop ? 46 : 66,
        flexDirection: 'row',
        alignItems: 'center',
        gap: desktop ? 9 : 14,
        paddingHorizontal: metrics.rowInset,
        paddingVertical: desktop ? 7 : metrics.rowPadding,
      }}
      style={{
        background: selected
          ? desktop
            ? colors.tonal
            : alphaColor(colors.ink, 0.1)
          : hovered && hoverable
            ? colors.elevated
            : (surface ?? colors.surface),
        cornerRadius: desktop ? 0 : metrics.rowRadius,
      }}
    >
      {icon ? (
        <View layout={{ width: 24, alignItems: 'center' }}>
          <Icon source={icon} size={20} color={selected ? colors.ink : colors.muted} />
        </View>
      ) : null}
      <View layout={{ flex: 1, gap: desktop ? 2 : 4 }}>
        <Text
          weight={selected ? 'bold' : 'medium'}
          fontSize={desktop ? 13 : 15}
          color={danger ? colors.danger : colors.ink}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text weight="regular" fontSize={12} lineHeight={desktop ? 16 : 18} color={colors.muted}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {dropdown ? (
        <View
          layout={{
            maxWidth: '56%',
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 11,
            paddingRight: 8,
          }}
          style={{ background: colors.tonal, cornerRadius: 8 }}
        >
          <Text weight="medium" fontSize={12.5} color={colors.ink} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {value}
          </Text>
          <Icon source={chevronDown} size={13} color={colors.muted} />
        </View>
      ) : value ? (
        <Text
          weight="medium"
          fontSize={12}
          color={colors.muted}
          numberOfLines={1}
          layout={{ maxWidth: '38%' }}
        >
          {value}
        </Text>
      ) : null}
      {children ??
        right ??
        (selected && !navigation ? (
          <Icon source={checkIcon} size={18} color={colors.brand} />
        ) : navigation && !dropdown ? (
          <Icon source={chevronRight} size={20} color={colors.muted} />
        ) : null)}
    </Pressable>
    </View>
  )
}
