import { Platform } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { Pressable } from '@/components/Pressable'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import {
  availableSections,
  defaultOrder,
  type Lab,
  labNames,
  moveSection,
  sections,
  updateLabs,
  useLabs,
} from '@/labs'
import { metrics } from '@/layout-metrics'

const descriptions: Record<Exclude<Lab, 'home'>, string> = {
  handoff:
    'Pause, then resume on a device using the same Flux Server account. Local files stay separate.',
  spoilers: 'Hide episode details until watched.',
  artwork: 'Choose posters and backdrops in the gallery.',
  collections: 'Group your library on Home by genre, runtime, rating, language or watch status.',
  recommend: 'Pick a mood on Home to get suggestions.',
  releases: 'See recent watchlist releases on Home.',
  follow: 'Follow people from their profiles to see upcoming releases.',
  downloads: 'Save the next episode over Wi-Fi and remove watched automatic downloads.',
}
export function LabsSettings({ onCustomize }: { onCustomize: () => void }) {
  const { enabled, people } = useLabs()
  const insets = useSafeAreaInsets()
  function experiment(key: Exclude<Lab, 'home'>) {
    return (
      <SettingsRow title={labNames[key]} subtitle={descriptions[key]}>
        <Toggle
          value={enabled[key] === true}
          onValueChange={(value) => updateLabs({ enabled: { ...enabled, [key]: value } })}
        />
      </SettingsRow>
    )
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
        <SettingsSectionLabel>Home · This session</SettingsSectionLabel>
        <SettingsGroup>
          <SettingsRow
            title={labNames.home}
            subtitle="Reorder or hide sections."
            value={enabled.home ? 'On' : 'Off'}
            navigation
            onPress={onCustomize}
          />
          {experiment('recommend')}
          {experiment('collections')}
          {experiment('releases')}
          {experiment('follow')}
        </SettingsGroup>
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
        <SettingsSectionLabel>Viewing · This session</SettingsSectionLabel>
        <SettingsGroup>
          {experiment('spoilers')}
          {experiment('artwork')}
          {experiment('handoff')}
          {Platform.OS === 'android' ? experiment('downloads') : null}
        </SettingsGroup>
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
        <SettingsSectionLabel>This session</SettingsSectionLabel>
        <SettingsGroup>
          <SettingsRow
            title="Custom layout"
            subtitle="Reorder or hide sections below the featured titles."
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
              />
            </SettingsGroup>
          </>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  )
}
