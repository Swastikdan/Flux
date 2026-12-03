import { View } from 'nitro-ui-renderer'
import type { ThemePreference } from '../state'
import { alphaColor, useColors } from '../theme'
import { Pressable } from './Pressable'
import { Text } from './Text'

const options: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

function ScreenPreview() {
  return (
    <View layout={{ flex: 1, paddingHorizontal: 8, paddingTop: 13 }}>
      <View layout={{ height: 4, width: 24 }} style={{ background: 'rgba(122,122,128,0.52)', cornerRadius: 99 }} />
      <View layout={{ marginTop: 6, height: 23 }} style={{ background: 'rgba(122,122,128,0.30)', cornerRadius: 5 }} />
      <View layout={{ marginTop: 6, gap: 4 }}>
        <View layout={{ height: 5, width: '82%' }} style={{ background: 'rgba(122,122,128,0.52)', cornerRadius: 99 }} />
        <View layout={{ height: 5, width: '62%' }} style={{ background: 'rgba(122,122,128,0.30)', cornerRadius: 99 }} />
      </View>
      <View layout={{ marginTop: 6, flexDirection: 'row', gap: 4 }}>
        <View layout={{ flex: 1, height: 12 }} style={{ background: 'rgba(122,122,128,0.30)', cornerRadius: 4 }} />
        <View layout={{ flex: 1, height: 12 }} style={{ background: 'rgba(122,122,128,0.30)', cornerRadius: 4 }} />
      </View>
    </View>
  )
}

function PhonePreview({ mode }: { mode: ThemePreference }) {
  const dark = mode === 'dark'
  const lightBg = '#ECECEE'
  const darkBg = '#2F2F32'
  return (
    <View
      layout={{ width: 72, height: 104, overflow: 'hidden', borderWidth: 1.5 }}
      style={{
        borderColor: mode === 'system' ? '#7B7B83' : dark ? '#49494D' : '#D6D6DA',
        cornerRadius: 19,
        background: dark ? darkBg : lightBg,
      }}
    >
      {mode === 'system' ? (
        <View layout={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%' }} style={{ background: darkBg }} />
      ) : null}
      <View
        layout={{ position: 'absolute', top: 3, right: 3, bottom: 3, left: 3, overflow: 'hidden' }}
        style={{ cornerRadius: 16, background: mode === 'system' ? '#FAFAFB' : dark ? '#151517' : '#FAFAFB' }}
      >
        {mode === 'system' ? (
          <View layout={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%' }} style={{ background: '#151517' }} />
        ) : null}
        <ScreenPreview />
      </View>
      <View
        layout={{ position: 'absolute', left: 26, top: 7, height: 4, width: 20 }}
        style={{
          background: mode === 'system' ? '#1B1B1D' : dark ? '#09090A' : '#3B3B3F',
          cornerRadius: 99,
        }}
      />
      <View
        layout={{ position: 'absolute', bottom: 6, left: 25, height: 2.5, width: 22 }}
        style={{
          background: mode === 'system' ? '#8C8C92' : dark ? '#D8D8DC' : '#3B3B3F',
          cornerRadius: 99,
        }}
      />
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
    <View layout={{ flexDirection: 'row', padding: 12 }} style={{ background: colors.surface, cornerRadius: 22 }}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            layout={{ flex: 1, alignItems: 'center', gap: 10, paddingVertical: 6 }}
            pressScale={0.97}
          >
            <View
              layout={{ padding: 2, borderWidth: 2 }}
              style={{ borderColor: active ? colors.brand : 'transparent', cornerRadius: 22 }}
            >
              <PhonePreview mode={option.value} />
            </View>
            <View
              layout={{ minWidth: 68, paddingVertical: 6, paddingHorizontal: 12, alignItems: 'center' }}
              style={{ background: active ? colors.brand : alphaColor(colors.ink, 0.06), cornerRadius: 999 }}
            >
              <Text weight="medium" fontSize={12.5} color={active ? colors.onBrand : colors.muted}>
                {option.label}
              </Text>
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}
