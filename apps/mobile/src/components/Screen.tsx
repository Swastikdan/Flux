import { pageGutter } from '@/desktop'
import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useDesktopHeader } from '@/desktop-header'
import { useColors } from '@/theme'
import { BackButton } from '@/components/Buttons'
import { Text } from '@/components/Text'

function HeaderTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const colors = useColors()
  const compact = title.length >= 8
  return (
    <View layout={{ flex: 1, gap: 4 }}>
      <Text
        weight="black"
        fontSize={compact ? 26 : 30}
        lineHeight={36}
        numberOfLines={2}
        color={colors.ink}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text weight="regular" fontSize={13} lineHeight={18} numberOfLines={2} color={colors.muted}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  )
}

export function PageHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  onBack: () => void
  right?: ReactNode
}) {
  const { backAction, setTitle, setPaneHeader } = useDesktopHeader()
  const latestBack = useRef(onBack)
  latestBack.current = onBack
  useLayoutEffect(() => {
    if (!setPaneHeader) return
    setPaneHeader({ title, onBack: () => latestBack.current() })
    return () => setPaneHeader(null)
  }, [setPaneHeader, title])
  useLayoutEffect(() => {
    if (!backAction) return
    setTitle(title)
    backAction.current = onBack
    return () => { backAction.current = undefined }
  }, [backAction, onBack, setTitle, title])
  if (backAction || setPaneHeader) {
    if (!subtitle && !right) return null
    return (
      <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: pageGutter, paddingVertical: 10, gap: 12 }}>
        <View layout={{ flex: 1 }}>
          {subtitle ? <Text fontSize={13} lineHeight={18}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
    )
  }
  return <TabHeader title={title} subtitle={subtitle} onBack={onBack} right={right} />
}

export function TabHeader({
  title,
  subtitle,
  right,
  onBack,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
  onBack?: () => void
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      layout={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        paddingTop: insets.top + 18,
        paddingHorizontal: pageGutter,
        paddingBottom: 12,
        gap: 8,
      }}
      style={{ background: colors.canvas }}
    >
      <View layout={{ flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        {onBack ? (
          <View layout={{ marginTop: -6 }}>
            <BackButton onPress={onBack} />
          </View>
        ) : null}
        <HeaderTitle title={title} subtitle={subtitle} />
      </View>
      {right ? (
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '45%' }}>
          {right}
        </View>
      ) : null}
    </View>
  )
}
