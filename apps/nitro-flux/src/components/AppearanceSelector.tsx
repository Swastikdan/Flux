import { View } from 'nitro-ui-renderer'
import type { ThemePreference } from '../state'
import { useColors } from '../theme'
import { Pressable } from './Pressable'
import { Text } from './Text'

const options: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

function PhonePreview({ mode }: { mode: ThemePreference }) {
  const dark = mode === 'dark'
  const lightBg = '#F3F3F5'
  const darkBg = '#1B1B1F'
  return (
    <View
      layout={{ width: 64, height: 94, overflow: 'hidden', borderWidth: 1.5, padding: 3 }}
      style={{
        borderColor: mode === 'system' ? '#8A8A90' : dark ? '#4A4A50' : '#D8D8DC',
        cornerRadius: 17,
        background: mode === 'system' ? lightBg : dark ? darkBg : lightBg,
      }}
    >
      {mode === 'system' ? (
        <View layout={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%' }} style={{ background: darkBg }} />
      ) : null}
      <View layout={{ flex: 1, overflow: 'hidden', padding: 6, gap: 4 }} style={{ background: mode === 'system' ? '#FAFAFB' : dark ? '#151517' : '#FAFAFB', cornerRadius: 13 }}>
        <View layout={{ height: 3, width: 18 }} style={{ background: dark ? '#E6E6E8' : '#3A3A3E', cornerRadius: 99, opacity: 0.5 }} />
        <View layout={{ height: 18, width: '100%' }} style={{ background: dark ? '#2B2B30' : '#E3E3E7', cornerRadius: 5 }} />
        <View layout={{ height: 5, width: '82%' }} style={{ background: dark ? '#3A3A40' : '#D2D2D8', cornerRadius: 99 }} />
        <View layout={{ height: 5, width: '58%' }} style={{ background: dark ? '#3A3A40' : '#D2D2D8', cornerRadius: 99 }} />
        <View layout={{ flexDirection: 'row', gap: 4 }}>
          <View layout={{ flex: 1, height: 12 }} style={{ background: dark ? '#2B2B30' : '#E3E3E7', cornerRadius: 4 }} />
          <View layout={{ flex: 1, height: 12 }} style={{ background: dark ? '#2B2B30' : '#E3E3E7', cornerRadius: 4 }} />
        </View>
      </View>
      {mode === 'system' ? (
        <View layout={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%' }}>
          <View layout={{ flex: 1, padding: 6, gap: 4 }}>
            <View layout={{ height: 3, width: 18 }} style={{ background: '#E6E6E8', cornerRadius: 99, opacity: 0.5 }} />
            <View layout={{ height: 18, width: '100%' }} style={{ background: '#2B2B30', cornerRadius: 5 }} />
            <View layout={{ height: 5, width: '82%' }} style={{ background: '#3A3A40', cornerRadius: 99 }} />
            <View layout={{ height: 5, width: '58%' }} style={{ background: '#3A3A40', cornerRadius: 99 }} />
          </View>
        </View>
      ) : null}
    </View>
  )
}

export function AppearanceSelector({
  value,
  onChange,
}: {
  value: ThemePreference
  onChange: (value: ThemePreference) => void
}) {
  const colors = useColors()
  return (
    <View layout={{ flexDirection: 'row', padding: 10, gap: 6 }} style={{ background: colors.surface, cornerRadius: 20 }}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            layout={{ flex: 1, alignItems: 'center', gap: 8, paddingVertical: 6 }}
            pressScale={0.97}
          >
            <View
              layout={{ padding: 2, borderWidth: 2 }}
              style={{ borderColor: active ? colors.brand : 'transparent', cornerRadius: 20 }}
            >
              <PhonePreview mode={option.value} />
            </View>
            <View
              layout={{ minWidth: 62, paddingVertical: 5, paddingHorizontal: 10, alignItems: 'center' }}
              style={{ background: active ? colors.brand : colors.hover, cornerRadius: 999 }}
            >
              <Text weight={active ? 'bold' : 'medium'} fontSize={11} color={active ? colors.onBrand : colors.ink}>
                {option.label}
              </Text>
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}
