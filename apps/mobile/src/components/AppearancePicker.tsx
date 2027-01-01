import { View } from 'nitro-ui-renderer'
import monitorIcon from '@/assets/icons/monitor.svg'
import moonIcon from '@/assets/icons/moon.svg'
import sunIcon from '@/assets/icons/sun.svg'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { metrics } from '@/layout-metrics'
import { useApp } from '@/state'
import { palettes, useColors, type ThemeMode } from '@/theme'

const modes = [
  { value: 'light', label: 'Light', icon: sunIcon },
  { value: 'dark', label: 'Dark', icon: moonIcon },
  { value: 'system', label: 'System', icon: monitorIcon },
] as const

/** Theme choice for the wide settings pages. */
export function AppearancePicker() {
  return (
    <View layout={{ flexDirection: 'row', gap: 10, maxWidth: 560 }}>
      {modes.map((mode) => (
        <ThemeTile key={mode.value} {...mode} />
      ))}
    </View>
  )
}

function Window({ mode }: { mode: 'light' | 'dark' }) {
  const colors = palettes[mode]
  return (
    <View layout={{ flex: 1, padding: 10, gap: 6 }} style={{ background: colors.canvas }}>
      <View layout={{ width: 34, height: 5 }} style={{ background: colors.muted, cornerRadius: 3 }} />
      <View layout={{ flex: 1 }} style={{ background: colors.hover, cornerRadius: 5 }} />
      <View layout={{ flexDirection: 'row', gap: 5 }}>
        {[0, 1].map((card) => (
          <View
            key={card}
            layout={{ flex: 1, height: 14 }}
            style={{ background: colors.tonal, cornerRadius: 4 }}
          />
        ))}
      </View>
    </View>
  )
}

function ThemeTile({ value, label, icon }: { value: ThemeMode; label: string; icon: typeof sunIcon }) {
  const colors = useColors()
  const { preferences, setPreference } = useApp()
  const selected = preferences.theme === value
  return (
    <View layout={{ flex: 1, minWidth: 0 }}>
      <Pressable
        onPress={() => setPreference('theme', value)}
        haptic="selection"
        layout={{ padding: 6, gap: 8, borderWidth: 1.5 }}
        style={{
          background: selected ? colors.elevated : colors.surface,
          borderColor: selected ? colors.ink : 'transparent',
          cornerRadius: metrics.groupRadius,
        }}
      >
        <View
          layout={{ height: 82, flexDirection: 'row', overflow: 'hidden' }}
          style={{ cornerRadius: 14 }}
        >
          {value === 'system' ? (
            <>
              <Window mode="light" />
              <Window mode="dark" />
            </>
          ) : (
            <Window mode={value} />
          )}
        </View>
        <View
          layout={{
            height: 24,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
          }}
        >
          <Icon source={icon} size={15} color={selected ? colors.ink : colors.muted} />
          <Text weight="medium" fontSize={13} color={selected ? colors.ink : colors.muted}>
            {label}
          </Text>
        </View>
      </Pressable>
    </View>
  )
}
