import { View } from 'nitro-ui-renderer'
import { SegmentedControl } from '@/components/Buttons'
import { SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Toggle } from '@/components/Toggle'
import { useApp } from '@/state'

export function HapticsSettings() {
  const { preferences, setPreference } = useApp()
  return (
    <>
      <SettingsRow title="Use haptics">
        <Toggle
          value={preferences.hapticsEnabled}
          onValueChange={(value) => setPreference('hapticsEnabled', value)}
        />
      </SettingsRow>
      {preferences.hapticsEnabled ? (
        <View layout={{ gap: 8, paddingHorizontal: 4, paddingBottom: 12 }}>
          <SettingsSectionLabel>Strength</SettingsSectionLabel>
          <SegmentedControl
            value={preferences.hapticStrength}
            onChange={(value) => setPreference('hapticStrength', value)}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'standard', label: 'Standard' },
              { value: 'strong', label: 'Strong' },
            ]}
          />
          <SettingsSectionLabel>Frequency</SettingsSectionLabel>
          <SegmentedControl
            value={preferences.hapticFrequency}
            onChange={(value) => setPreference('hapticFrequency', value)}
            options={[
              { value: 'less', label: 'Less' },
              { value: 'standard', label: 'Standard' },
              { value: 'more', label: 'More' },
            ]}
          />
        </View>
      ) : null}
    </>
  )
}
