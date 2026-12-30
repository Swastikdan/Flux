import { Platform } from 'nitro-ui-core'
import { View } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { UpdateAction, usePhoneUpdate } from '@/components/PhoneUpdate'
import downloadIcon from '@/assets/icons/download.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import { getInstalledAppVersionLabel } from '@/local-library'
import type { RootStackParamList } from '@/navigation'
import { FluxStorage } from 'app-fluxstorage'
import { useApp } from '@/state'
import {
  FluxMark,
  Notice,
  Pressable,
  SettingsGroup,
  SettingsRow,
  SettingsSectionLabel,
  Text,
  Toggle,
  useColors,
} from '@/ui'
import chevronRight from '@/assets/icons/chevron-right.svg'
import { Icon } from '@/components/Icon'
import { updateStatus } from '@/update-status'

type Stack = StackNavigationProp<RootStackParamList>

export function AppUpdateSection({
  showSectionLabel = true,
  onShowLicenses,
}: {
  showSectionLabel?: boolean
  onShowLicenses?: () => void
}) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const { preferences, setPreference } = useApp()
  const { ui, message } = usePhoneUpdate()
  const openLicenses =
    onShowLicenses ?? (() => navigation.push('SettingsPage', { page: 'licenses' }))
  const versionLabel = getInstalledAppVersionLabel()
  const status = Platform.OS !== 'android' ? message : ui.ready && ui.version ? `UI ${ui.version} ready` : updateStatus(ui)

  return (
    <View layout={{ gap: 10 }}>
      {showSectionLabel ? <SettingsSectionLabel>About</SettingsSectionLabel> : null}
      <SettingsGroup>
        <Pressable
          onPress={() => navigation.push('SettingsPage', { page: 'about' })}
          pressScale={0.99}
          layout={{
            minHeight: 64,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
          style={{ background: colors.surface, cornerRadius: 6 }}
        >
          <View layout={{ width: 24, alignItems: 'center' }}>
            <FluxMark size={22} />
          </View>
          <View layout={{ flex: 1, gap: 2 }}>
            <Text weight="medium" fontSize={15} color={colors.ink}>
              Flux
            </Text>
            {versionLabel ? (
              <Text weight="regular" fontSize={12} color={colors.muted}>
                {versionLabel}
                {!showSectionLabel && ui.build ? ` · UI build ${ui.build}` : ''}
              </Text>
            ) : null}
          </View>
          <Icon source={chevronRight} size={20} color={colors.muted} />
        </Pressable>
        <SettingsRow title="Automatically check for app updates" icon={refreshIcon}>
          <Toggle
            value={preferences.autoUpdate}
            onValueChange={(next) => {
              setPreference('autoUpdate', next)
              if (next && Platform.OS === 'android') FluxStorage.checkUiUpdate()
            }}
          />
        </SettingsRow>
        <SettingsRow title="App update" icon={downloadIcon} subtitle={status}>
          <UpdateAction />
        </SettingsRow>
        {ui.notes && (ui.apkVersion || ui.ready) ? (
          <View layout={{ paddingHorizontal: 16, paddingVertical: 12 }}>
            <Text fontSize={14} color={colors.muted}>{ui.notes}</Text>
          </View>
        ) : null}
        <SettingsRow title="Open Source Licenses" navigation onPress={openLicenses} last />
      </SettingsGroup>
      {message && Platform.OS === 'android' ? <Notice message={message} /> : null}
    </View>
  )
}
