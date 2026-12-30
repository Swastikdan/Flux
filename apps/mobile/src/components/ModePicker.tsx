import { View } from 'nitro-ui-renderer'
import { Pressable } from '@/components/Pressable'
import { SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import { useApp } from '@/state'
import { palettes, useColors, type ThemeMode } from '@/theme'

const modes = { light: 'Light', dark: 'Dark', system: 'System' } as const
const blue = palettes.light.brand

function Phone({ dark }: { dark: boolean }) {
  const ink = dark ? '#F4F4F4' : '#222224'
  const block = dark ? '#39393D' : '#D7D7DB'
  const line = dark ? '#58585E' : '#BCBCC0'
  return (
    <View
      layout={{ width: 62, height: 92, paddingHorizontal: 9, paddingVertical: 6, gap: 5 }}
      style={{ background: dark ? '#151517' : '#FAFAFB', cornerRadius: 16 }}
    >
      <View layout={{ alignSelf: 'center', width: 17, height: 4 }} style={{ background: '#262628', cornerRadius: 3 }} />
      <View layout={{ width: 22, height: 4 }} style={{ background: line, cornerRadius: 3 }} />
      <View layout={{ height: 21 }} style={{ background: block, cornerRadius: 5 }} />
      <View layout={{ width: 36, height: 4 }} style={{ background: line, cornerRadius: 3 }} />
      <View layout={{ width: 26, height: 4 }} style={{ background: block, cornerRadius: 3 }} />
      <View layout={{ flexDirection: 'row', gap: 4 }}>
        <View layout={{ flex: 1, height: 11 }} style={{ background: block, cornerRadius: 4 }} />
        <View layout={{ flex: 1, height: 11 }} style={{ background: block, cornerRadius: 4 }} />
      </View>
      <View layout={{ alignSelf: 'center', width: 20, height: 2 }} style={{ background: ink, cornerRadius: 2 }} />
    </View>
  )
}

export function ModePicker() {
  const colors = useColors()
  const { preferences, setPreference } = useApp()
  return (
    <>
      <SettingsSectionLabel>Mode</SettingsSectionLabel>
      <View
        layout={{ flexDirection: 'row', paddingVertical: 18, paddingHorizontal: 8 }}
        style={{ background: colors.surface, cornerRadius: 20 }}
      >
        {(Object.keys(modes) as ThemeMode[]).map((mode) => {
          const selected = preferences.theme === mode
          return (
            <Pressable
              key={mode}
              layout={{ flex: 1, alignItems: 'center', gap: 9 }}
              haptic="light"
              onPress={() => setPreference('theme', mode)}
            >
              <View
                layout={{ borderWidth: 2, padding: 2 }}
                style={{ borderColor: selected ? blue : 'transparent', cornerRadius: 22 }}
              >
                <View
                  layout={{ overflow: 'hidden', borderWidth: 1 }}
                  style={{ borderColor: '#909094', cornerRadius: 17 }}
                >
                  <Phone dark={mode === 'dark'} />
                  {mode === 'system' ? (
                    <View layout={{ position: 'absolute', right: 0, top: 0, width: 31, overflow: 'hidden' }}>
                      <View layout={{ marginLeft: -31 }}><Phone dark /></View>
                    </View>
                  ) : null}
                </View>
              </View>
              <View
                layout={{ minWidth: 72, height: 32, alignItems: 'center', justifyContent: 'center' }}
                style={{ background: selected ? blue : colors.tonal, cornerRadius: 16 }}
              >
                <Text weight="medium" fontSize={14} color={selected ? '#FFFFFF' : colors.onTonal}>
                  {modes[mode]}
                </Text>
              </View>
            </Pressable>
          )
        })}
      </View>
    </>
  )
}
