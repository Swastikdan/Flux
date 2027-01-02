import { desktop } from '@/desktop'
import { openWebURL } from '@/links'
import { View } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useContext, useEffect, useRef, useState } from 'react'
import cloudIcon from '@/assets/icons/cloud.svg'
import linkIcon from '@/assets/icons/link.svg'
import { ActionBar, SecondaryButton, PrimaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import {
  SettingsGroup,
  SettingsScroll,
  SettingsRow,
  SettingsSectionLabel,
  SettingsSplit,
} from '@/components/Settings'
import { SkeletonBlock } from '@/components/Skeleton'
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

export function PebblyScreen({
  returnOnSync = false,
  embedded = false,
}: {
  returnOnSync?: boolean
  embedded?: boolean
} = {}) {
  const navigation = useNavigation<Stack>()
  const split = useContext(SettingsSplit) > 0
  const colors = useColors()
  const {
    online,
    pebbly,
    pebblyPhase,
    pebblyError,
    pebblyChallenge,
    startPebblyDeviceLink,
    disconnectPebbly,
    syncPebbly,
  } = useApp()
  const [busy, setBusy] = useState(false)
  const [requestingCode, setRequestingCode] = useState(false)
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const connected = Boolean(pebbly.token)
  const wasDisconnectedRef = useRef(!connected)
  const returnedRef = useRef(false)

  useEffect(() => {
    if (!connected) wasDisconnectedRef.current = true
  }, [connected])

  useEffect(() => {
    if (!returnOnSync || !wasDisconnectedRef.current || returnedRef.current) return
    if (connected && pebblyPhase === 'connected') {
      returnedRef.current = true
      navigation.goBack()
    }
  }, [returnOnSync, connected, pebblyPhase, navigation])

  useEffect(() => {
    if (connected || !pebblyChallenge) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [connected, pebblyChallenge])

  const remainingSeconds = pebblyChallenge
    ? Math.max(0, Math.ceil((pebblyChallenge.expiresAt - now) / 1000))
    : 0
  const activeChallenge = pebblyChallenge && remainingSeconds > 0 ? pebblyChallenge : null
  const expiryText =
    remainingSeconds > 0
      ? `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`
      : ''

  const requestChallenge = async () => {
    setRequestingCode(true)
    setMessage('')
    try {
      return await startPebblyDeviceLink(pebbly.url)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not reach Pebbly.')
      return null
    } finally {
      setRequestingCode(false)
    }
  }

  useEffect(() => {
    if (connected || !online) return
    if (pebblyChallenge && pebblyChallenge.expiresAt > Date.now() + 15_000) return
    void requestChallenge()
  }, [connected, online])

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

  const openConnectPage = async () => {
    setMessage('')
    let challenge =
      pebblyChallenge && pebblyChallenge.expiresAt > Date.now() + 15_000 ? pebblyChallenge : null
    if (!challenge) {
      challenge = await requestChallenge()
    }
    if (!challenge) return
    void openWebURL(challenge.verificationUrl).catch(() => {
      setMessage('Could not open the Pebbly website.')
    })
  }

  const statusHeadline =
    pebblyPhase === 'syncing'
      ? 'Syncing…'
      : pebblyPhase === 'connecting'
        ? 'Linking…'
        : pebblyPhase === 'error'
          ? 'Needs attention'
          : !online
            ? 'Offline'
            : pebbly.lastSyncAt != null
              ? 'Up to date'
              : 'Connected'

  const buttons = (
    <>
      <PrimaryButton
        label={pebblyPhase === 'syncing' ? 'Syncing…' : 'Sync now'}
        onPress={() => void run(syncPebbly)}
        disabled={busy || pebblyPhase === 'syncing'}
      />
      <SecondaryButton
        label="Disconnect Pebbly"
        onPress={() => {
          disconnectPebbly()
          setMessage('')
        }}
        disabled={busy}
      />
    </>
  )

  const linkButton = (
    <PrimaryButton
      label={
        pebblyPhase === 'connecting'
          ? 'Linking…'
          : requestingCode && !pebblyChallenge
            ? 'Preparing…'
            : 'Open Pebbly'
      }
      onPress={() => void openConnectPage()}
      disabled={busy || requestingCode || !online || pebblyPhase === 'connecting'}
    />
  )
  const newCode = (
    <SecondaryButton
      label={requestingCode ? 'Generating code…' : 'Get new code'}
      size={split ? 'regular' : 'compact'}
      onPress={() => void requestChallenge()}
      disabled={busy || requestingCode || !online || pebblyPhase === 'connecting'}
    />
  )

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {!embedded ? (
        <PageHeader
          title="Pebbly sync"
          subtitle="Sync your watchlist, watch statuses, and collections with Pebbly."
          onBack={() => navigation.goBack()}
        />
      ) : null}
      <SettingsScroll top={8} gap={16}>
        {connected ? (
          <>
            <View
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 }}
              style={{ background: colors.surface, cornerRadius: 20 }}
            >
              <View
                layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
                style={{ background: colors.elevated, cornerRadius: 999 }}
              >
                <Icon source={cloudIcon} size={24} color={colors.ink} />
              </View>
              <View layout={{ flex: 1, gap: 5 }}>
                <Text weight="bold" fontSize={16} color={colors.ink}>
                  {statusHeadline}
                </Text>
                <Text fontSize={13} lineHeight={19} color={colors.muted}>
                  Last synced {lastSyncLabel(pebbly.lastSyncAt)} · {host(pebbly.url)}
                </Text>
              </View>
              {split ? <View layout={{ flexDirection: desktop ? 'row-reverse' : 'row', gap: desktop ? 8 : 10 }}>{buttons}</View> : null}
            </View>

            {split ? null : (
              <>
            <SettingsSectionLabel>Connection</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Server" value={host(pebbly.url)} />
              <SettingsRow title="Last sync" value={lastSyncLabel(pebbly.lastSyncAt)} />
              <SettingsRow
                title="Status"
                value={
                  pebblyPhase === 'syncing'
                    ? 'Syncing…'
                    : pebblyPhase === 'error'
                      ? 'Needs attention'
                      : pebblyPhase === 'connected'
                        ? 'Connected'
                        : 'Off'
                }
                last
              />
            </SettingsGroup>
              </>
            )}
            {pebblyError || message ? (
              <Notice message={pebblyError || message} tone="danger" />
            ) : null}
            {split ? null : buttons}
          </>
        ) : (
          <>
            <View
              layout={{
                gap: split ? 24 : 16,
                padding: 20,
                flexDirection: split ? 'row' : 'column',
              }}
              style={{ background: colors.surface, cornerRadius: 20 }}
            >
              <View layout={{ flex: split ? 1 : undefined, gap: 16 }}>
                <View
                  layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
                  style={{ background: colors.elevated, cornerRadius: 999 }}
                >
                  <Icon source={cloudIcon} size={24} color={colors.ink} />
                </View>
                <View layout={{ gap: 6 }}>
                  <Text weight="bold" fontSize={18} color={colors.ink}>
                    Link your Pebbly account
                  </Text>
                  <Text fontSize={13} lineHeight={19} color={colors.muted}>
                    Approve in Pebbly on this device or enter this code at{' '}
                    {host(pebblyBaseUrl(pebbly.url))}/connect-flux.
                  </Text>
                </View>
                {split && !desktop ? (
                  <View layout={{ flexDirection: 'row', gap: 10 }}>
                    {linkButton}
                    {newCode}
                  </View>
                ) : null}
              </View>

              <View layout={{ flex: split ? 1 : undefined, gap: 16 }}>
                <View
                  layout={{
                    flex: split && !desktop ? 1 : undefined,
                    justifyContent: 'center',
                    paddingVertical: 16,
                    paddingHorizontal: 14,
                    alignItems: 'center',
                    gap: 6,
                  }}
                  style={{ background: colors.elevated, cornerRadius: 14 }}
                >
                  {requestingCode && !activeChallenge ? (
                    <SkeletonBlock width={170} height={30} radius={8} />
                  ) : (
                    <Text weight="black" fontSize={26} color={colors.ink}>
                      {activeChallenge?.userCode ?? '---- ----'}
                    </Text>
                  )}
                  <Text weight="medium" fontSize={11.5} color={colors.muted}>
                    {pebblyPhase === 'connecting'
                      ? 'Finishing connection…'
                      : activeChallenge
                        ? `Waiting for approval · Expires in ${expiryText}`
                        : requestingCode
                          ? 'Requesting linking code…'
                          : !online
                            ? 'Offline'
                            : pebblyError
                              ? pebblyError
                              : 'Select Get new code to link'}
                  </Text>
                </View>
                {desktop ? (
                  <ActionBar>
                    {linkButton}
                    {newCode}
                  </ActionBar>
                ) : null}
              </View>

              {split ? null : (
                <>
                  {linkButton}
                  <View layout={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                    <Icon source={linkIcon} size={14} color={colors.muted} />
                    <Text
                      weight="regular"
                      fontSize={12}
                      lineHeight={18}
                      color={colors.muted}
                      layout={{ flex: 1 }}
                    >
                      Flux connects automatically as soon as you tap Approve.
                    </Text>
                  </View>
                </>
              )}
            </View>

            {message || pebblyError ? (
              <Notice message={message || pebblyError} tone="danger" />
            ) : null}

            {split ? null : newCode}
          </>
        )}
      </SettingsScroll>
    </View>
  )
}
