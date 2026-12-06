import { Linking } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import cloudIcon from '@/assets/icons/cloud.svg'
import linkIcon from '@/assets/icons/link.svg'
import { SecondaryButton, PrimaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import type { RootStackParamList } from '@/navigation'
import { pebblyBaseUrl } from '@/pebbly'
import { useApp } from '@/state'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

function host(value: string) {
  return value.replace(/^https?:\/\//, '').replace(/\/+$/, '')
}

function lastSyncLabel(value: number | null) {
  if (!value) return 'Never'
  const seconds = Math.max(0, Math.round((Date.now() - value) / 1000))
  if (seconds < 60) return 'Just now'
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`
  return new Date(value).toLocaleDateString()
}

export function PebblyScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const {
    pebbly,
    pebblyPhase,
    pebblyError,
    connectPebbly,
    disconnectPebbly,
    syncPebbly,
  } = useApp()
  const [url, setUrl] = useState(pebbly.url)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  const [message, setMessage] = useState('')
  const connected = Boolean(pebbly.token)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not sync with Pebbly.')
    } finally {
      setBusy(false)
    }
  }

  const openConnectPage = () => {
    setMessage('')
    void Linking.openURL(`${pebblyBaseUrl(url)}/connect-flux`).catch(() => {
      setMessage('Could not open the Pebbly website.')
    })
  }

  const statusHeadline = pebblyPhase === 'syncing'
    ? 'Syncing…'
    : pebblyPhase === 'connecting'
      ? 'Linking…'
      : pebblyPhase === 'error'
        ? 'Needs attention'
        : 'Up to date'

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title="Pebbly sync"
        subtitle="Sync your watchlist, watch statuses, and collections with Pebbly."
        onBack={() => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 28, gap: 16 }}>
          {connected ? (
            <>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 }} style={{ background: colors.surface, cornerRadius: 20 }}>
                <View layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
                  <Icon source={cloudIcon} size={24} color={colors.ink} />
                </View>
                <View layout={{ flex: 1, gap: 5 }}>
                  <Text weight="bold" fontSize={16} color={colors.ink}>{statusHeadline}</Text>
                  <Text fontSize={13} lineHeight={19} color={colors.muted}>
                    Last synced {lastSyncLabel(pebbly.lastSyncAt)} · {host(pebbly.url)}
                  </Text>
                </View>
              </View>

              <SettingsSectionLabel>Connection</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow title="Server" value={host(pebbly.url)} />
                <SettingsRow title="Last sync" value={lastSyncLabel(pebbly.lastSyncAt)} />
                <SettingsRow title="Status" value={
                  pebblyPhase === 'syncing'
                    ? 'Syncing…'
                    : pebblyPhase === 'error'
                      ? 'Needs attention'
                      : pebblyPhase === 'connected'
                        ? 'Connected'
                        : 'Off'
                } last />
              </SettingsGroup>
              {pebblyError || message ? <Notice message={pebblyError || message} tone="danger" /> : null}
              <PrimaryButton
                label={pebblyPhase === 'syncing' ? 'Syncing…' : 'Sync now'}
                onPress={() => void run(syncPebbly)}
                disabled={busy || pebblyPhase === 'syncing'}
              />
              <SecondaryButton
                label="Disconnect"
                onPress={() => {
                  disconnectPebbly()
                  setMessage('')
                }}
                disabled={busy}
              />
            </>
          ) : (
            <>
              <View layout={{ gap: 14, padding: 20 }} style={{ background: colors.surface, cornerRadius: 20 }}>
                <View layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
                  <Icon source={cloudIcon} size={24} color={colors.ink} />
                </View>
                <View layout={{ gap: 6 }}>
                  <Text weight="bold" fontSize={18} color={colors.ink}>Link your Pebbly account</Text>
                  <Text fontSize={13} lineHeight={19} color={colors.muted}>
                    Confirm on Pebbly, then come back. Your watchlist, watch statuses, and collections stay in sync both ways.
                  </Text>
                </View>
                <PrimaryButton
                  label={pebblyPhase === 'connecting' ? 'Linking…' : 'Continue on Pebbly'}
                  onPress={openConnectPage}
                  disabled={busy || pebblyPhase === 'connecting'}
                />
                <View layout={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <Icon source={linkIcon} size={14} color={colors.muted} />
                  <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted} layout={{ flex: 1 }}>
                    Flux returns here automatically after you confirm. No key to copy.
                  </Text>
                </View>
              </View>

              {message || pebblyError ? <Notice message={message || pebblyError} tone="danger" /> : null}

              {manual ? (
                <View layout={{ gap: 12, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
                  <Text weight="medium" fontSize={13} color={colors.muted}>Pebbly address</Text>
                  <TextInput
                    defaultValue={url}
                    placeholder="https://pebbly.swastik.workers.dev"
                    onTextChanged={(change) => setUrl(change.text)}
                    layout={{ minHeight: 52, paddingHorizontal: 12 }}
                    style={{ background: colors.elevated, cornerRadius: 12 }}
                  />
                  <Text weight="medium" fontSize={13} color={colors.muted}>Device token</Text>
                  <TextInput
                    placeholder="flux_…"
                    onTextChanged={(change) => setToken(change.text)}
                    layout={{ minHeight: 52, paddingHorizontal: 12 }}
                    style={{ background: colors.elevated, cornerRadius: 12 }}
                  />
                  <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                    Create a token on Pebbly → Connect Flux, then paste it here.
                  </Text>
                  <PrimaryButton
                    label={busy ? 'Connecting…' : 'Connect with token'}
                    onPress={() => void run(() => connectPebbly(url, token))}
                    disabled={busy || !token.trim()}
                  />
                </View>
              ) : (
                <SecondaryButton
                  label="Use a device token instead"
                  onPress={() => {
                    setMessage('')
                    setManual(true)
                  }}
                />
              )}
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
