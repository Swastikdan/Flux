import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { Pressable } from '@/components/Pressable'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import {
  availableSections,
  defaultOrder,
  labNames,
  moveSection,
  sections,
  updateLabs,
  useLabs,
} from '@/labs'
import { metrics } from '@/layout-metrics'

export function LabsSettings() {
  const { enabled } = useLabs()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
      <ScrollViewContent
        layout={{
          paddingHorizontal: metrics.gutter,
          paddingBottom: insets.bottom + 28,
          gap: metrics.sectionGap,
        }}
      >
        {Platform.OS === 'android' ? (
          <SettingsGroup>
            <SettingsRow
              title={labNames.downloads}
              subtitle="Save the next episode over Wi-Fi and remove watched automatic downloads."
              last
            >
              <Toggle
                value={enabled.downloads === true}
                onValueChange={(value) =>
                  updateLabs({ enabled: { ...enabled, downloads: value } })
                }
              />
            </SettingsRow>
          </SettingsGroup>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}

export function HomeLayoutSettings() {
  const labs = useLabs()
  const { enabled, order, hidden } = labs
  const available = availableSections(labs)
  const insets = useSafeAreaInsets()
  function move(index: number, by: number) {
    updateLabs({ order: moveSection(order, index, by, available) })
  }
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never">
      <ScrollViewContent
        layout={{
          paddingHorizontal: metrics.gutter,
          paddingBottom: insets.bottom + 28,
          gap: metrics.sectionGap,
        }}
      >
        <SettingsGroup>
          <SettingsRow
            title="Custom layout"
            subtitle="Reorder or hide sections below the featured titles."
            last
          >
            <Toggle
              value={!!enabled.home}
              onValueChange={(home) => updateLabs({ enabled: { ...enabled, home } })}
            />
          </SettingsRow>
        </SettingsGroup>
        {enabled.home ? (
          <>
            <SettingsSectionLabel>Home sections</SettingsSectionLabel>
            <SettingsGroup>
              {available.map((key, index) => (
                <SettingsRow key={key} title={sections[key]}>
                  <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    {[-1, 1].map((by) => {
                      const disabled = index + by < 0 || index + by >= available.length
                      return (
                        <Pressable
                          key={by}
                          disabled={disabled}
                          style={{ opacity: disabled ? 0.25 : 1 }}
                          layout={{
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                          onPress={() => move(index, by)}
                        >
                          <Text fontSize={13}>{by < 0 ? 'Up' : 'Down'}</Text>
                        </Pressable>
                      )
                    })}
                    <Toggle
                      value={!hidden.includes(key)}
                      onValueChange={(show) =>
                        updateLabs({
                          hidden: show ? hidden.filter((k) => k !== key) : [...hidden, key],
                        })
                      }
                    />
                  </View>
                </SettingsRow>
              ))}
              <SettingsRow
                title="Reset home sections"
                onPress={() => updateLabs({ order: defaultOrder, hidden: [] })}
                last
              />
            </SettingsGroup>
          </>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}
