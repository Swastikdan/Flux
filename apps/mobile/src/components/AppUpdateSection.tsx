import { desktop, tv } from '@/desktop'
import { Platform } from 'nitro-ui-core'
import { View } from 'nitro-ui-renderer'
import { UpdateAction, usePhoneUpdate } from '@/components/PhoneUpdate'
import downloadIcon from '@/assets/icons/download.svg'
import refreshIcon from '@/assets/icons/refresh.svg'
import { getInstalledAppVersionLabel } from '@/local-library'
import { FluxStorage } from 'app-fluxstorage'
import { useOpenSettings } from '@/settings-nav'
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

export function AppUpdateSection({
  showSectionLabel = true,
  onShowLicenses,
}: {
  showSectionLabel?: boolean
  onShowLicenses?: () => void
}) {
  const openSettings = useOpenSettings()
  const colors = useColors()
  const { preferences, setPreference } = useApp()
  const { ui, message, offer } = usePhoneUpdate()
  const openLicenses =
    onShowLicenses ?? (() => openSettings('licenses'))
  const versionLabel = getInstalledAppVersionLabel()
  const mac = desktop && !tv
  const status = updateStatus(ui, mac || offer !== undefined || preferences.autoUpdate)

  return (
    <View layout={{ gap: 10 }}>
      {showSectionLabel ? <SettingsSectionLabel>About</SettingsSectionLabel> : null}
      <SettingsGroup>
        {/* Desktop shows this section on the About page itself. */}
        {desktop ? null : (
          <Pressable
            onPress={() => openSettings('about')}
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
                </Text>
              ) : null}
            </View>
            <Icon source={chevronRight} size={20} color={colors.muted} />
          </Pressable>
        )}
        {/* Only Android phones and the Mac have an update channel. */}
        {tv || Platform.OS === 'ios' ? null : (
          <>
            <SettingsRow title="Auto update" icon={refreshIcon}>
              <Toggle
                value={preferences.autoUpdate}
                onValueChange={(next) => {
                  setPreference('autoUpdate', next)
                  if (next && Platform.OS === 'android') FluxStorage.checkUiUpdate()
                }}
              />
            </SettingsRow>
            <SettingsRow title="App update" icon={downloadIcon} subtitle={status}>
              <UpdateAction install={mac} />
            </SettingsRow>
          </>
        )}
        <SettingsRow title="Open Source Licenses" navigation onPress={openLicenses} last />
      </SettingsGroup>
      {message && !tv ? <Notice message={message} /> : null}
    </View>
  )
}
