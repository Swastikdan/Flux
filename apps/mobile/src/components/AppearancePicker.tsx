import { View } from 'nitro-ui-renderer'
import { Pressable } from '@/components/Pressable'
import { SettingsSection } from '@/components/Settings'
import { Text } from '@/components/Text'
import { desktop } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { useApp } from '@/state'
import { themeColors, themes, useColors, type ThemeId } from '@/theme'

const ROW = 4
const ids = Object.keys(themes) as ThemeId[]
const rows = Array.from({ length: Math.ceil(ids.length / ROW) }, (_, row) =>
  Array.from({ length: ROW }, (_, column) => ids[row * ROW + column]),
)

export function AppearancePicker() {
  return (
    <SettingsSection title="Theme">
      <View layout={{ gap: 10 }}>
        {rows.map((row) => (
          <View key={row[0]} layout={{ flexDirection: 'row', gap: desktop ? 10 : 8 }}>
            {row.map((id, column) =>
              // An empty slot keeps the last row's tiles the same width as the others.
              id ? <ThemeTile key={id} id={id} /> : <View key={column} layout={{ flex: 1, minWidth: 0 }} />,
            )}
          </View>
        ))}
      </View>
    </SettingsSection>
  )
}

function ThemeTile({ id }: { id: ThemeId }) {
  const colors = useColors()
  const { preferences, setPreference } = useApp()
  const selected = preferences.theme === id
  const preview = themeColors(id)
  return (
    <View layout={{ flex: 1, minWidth: 0 }}>
      <Pressable
        onPress={() => setPreference('theme', id)}
        haptic="selection"
        layout={{ padding: 4, gap: 6, paddingBottom: 8, borderWidth: 1.5 }}
        style={{
          background: selected ? colors.elevated : colors.surface,
          borderColor: selected ? colors.ink : 'transparent',
          cornerRadius: metrics.groupRadius,
        }}
      >
        <View
          layout={{ height: desktop ? 112 : 84, padding: 8, gap: 5, overflow: 'hidden' }}
          style={{ background: preview.canvas, cornerRadius: 14 }}
        >
          <View layout={{ flex: 1 }} style={{ background: preview.tonal, cornerRadius: 5 }} />
          <View layout={{ flexDirection: 'row', gap: 4 }}>
            {[0, 1, 2].map((card) => (
              <View
                key={card}
                layout={{ flex: 1, height: desktop ? 26 : 18 }}
                style={{ background: preview.elevated, cornerRadius: 3 }}
              />
            ))}
          </View>
          <View layout={{ width: '60%', height: 6 }} style={{ background: preview.brand, cornerRadius: 3 }} />
        </View>
        <Text
          weight={selected ? 'bold' : 'medium'}
          fontSize={desktop ? 13 : 12}
          textAlign="center"
          numberOfLines={1}
          color={selected ? colors.ink : colors.muted}
        >
          {themes[id].label}
        </Text>
      </Pressable>
    </View>
  )
}
