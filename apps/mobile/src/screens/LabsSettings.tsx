import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Toggle } from '@/components/Toggle'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import {
  defaultOrder,
  moveSection,
  labNames,
  sections,
  updateLabs,
  useLabs,
  type Lab,
} from '@/labs'
import { metrics } from '@/layout-metrics'

const descriptions: Partial<Record<Lab, string>> = {
  handoff:
    'Pause, then resume on a device using the same Flux Server account. Local files stay separate.',
  spoilers: 'Hide episode details until watched.',
  artwork: 'Choose posters and backdrops in the gallery.',
  releases: 'See recent watchlist releases on Home.',
  follow: 'Follow people from their profiles to see upcoming releases.',
  downloads: 'Save the next episode over Wi-Fi and remove watched automatic downloads.',
}
export function LabsSettings() {
  const { enabled, order, hidden, people } = useLabs()
  const insets = useSafeAreaInsets()
  function move(index: number, by: number) {
    updateLabs({ order: moveSection(order, index, by) })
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
        <SettingsSectionLabel>Experimental features · This session</SettingsSectionLabel>
        <SettingsGroup>
          {(Object.keys(labNames) as Lab[])
            .filter((key) => key !== 'downloads' || Platform.OS === 'android')
            .map((key) => (
              <SettingsRow key={key} title={labNames[key]} subtitle={descriptions[key]}>
                <Toggle
                  value={enabled[key] === true}
                  onValueChange={(value) => updateLabs({ enabled: { ...enabled, [key]: value } })}
                />
              </SettingsRow>
            ))}
        </SettingsGroup>
        {enabled.home ? (
          <>
            <SettingsSectionLabel>Home sections</SettingsSectionLabel>
            <SettingsGroup>
              {order.map((key, index) => (
                <SettingsRow key={key} title={sections[key]}>
                  <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {index > 0 ? (
                      <Pressable layout={{ padding: 10 }} onPress={() => move(index, -1)}>
                        <Text fontSize={20}>↑</Text>
                      </Pressable>
                    ) : null}
                    {index < order.length - 1 ? (
                      <Pressable layout={{ padding: 10 }} onPress={() => move(index, 1)}>
                        <Text fontSize={20}>↓</Text>
                      </Pressable>
                    ) : null}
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
              />
            </SettingsGroup>
          </>
        ) : null}
        {enabled.follow && people.length ? (
          <>
            <SettingsSectionLabel>Following</SettingsSectionLabel>
            <SettingsGroup>
              {people.map((person) => (
                <SettingsRow
                  key={person.id}
                  title={person.name}
                  value="Unfollow"
                  onPress={() => updateLabs({ people: people.filter((p) => p.id !== person.id) })}
                />
              ))}
            </SettingsGroup>
          </>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}
