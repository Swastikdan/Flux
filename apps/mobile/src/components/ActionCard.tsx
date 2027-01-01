import { useDesktopInteraction } from 'nitro-ui-desktop'
import { View, type ViewRef } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { useRef, useState } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { desktop } from '@/desktop'
import { useColors } from '@/theme'

/** A large, equal-width choice for setup and empty pages on wide screens. */
export function ActionCard({
  icon,
  title,
  status,
  done = false,
  disabled = false,
  onPress,
}: {
  icon: ImageLoader
  title: string
  status: string
  done?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const ref = useRef<ViewRef>(null)
  const empty = useRef<ViewRef>(null)
  const [hovered, setHovered] = useState(false)
  useDesktopInteraction(desktop ? ref : empty, { onHoverChange: setHovered })
  return (
    <View ref={ref} layout={{ flex: 1, minWidth: 0 }}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        pressScale={0.98}
        layout={{ height: 168, padding: 18, justifyContent: 'space-between' }}
        style={{
          background: hovered ? colors.elevated : colors.surface,
          cornerRadius: 16,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <View
          layout={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
          }}
        >
          <View
            layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.tonal, cornerRadius: 12 }}
          >
            <Icon source={icon} size={21} color={colors.ink} />
          </View>
          {done ? <Icon source={checkIcon} size={17} color={colors.success} /> : null}
        </View>
        <View layout={{ gap: 3 }}>
          <Text weight="bold" fontSize={15} color={colors.ink} numberOfLines={1}>
            {title}
          </Text>
          <Text fontSize={12.5} lineHeight={17} color={colors.muted} numberOfLines={2}>
            {status}
          </Text>
        </View>
      </Pressable>
    </View>
  )
}
