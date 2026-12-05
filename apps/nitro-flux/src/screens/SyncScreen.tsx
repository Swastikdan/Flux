import { Linking } from 'nitro-ui-core'
import { ScrollView, ScrollViewContent, TextInput, View } from 'nitro-ui-renderer'
import { useEffect, useState } from 'react'
import cloudIcon from '../assets/icons/cloud.svg'
import linkIcon from '../assets/icons/link.svg'
import serverIcon from '../assets/icons/server-stack.svg'
import { BottomSheet } from '../components/BottomSheet'
import { PrimaryButton, SecondaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '../components/Settings'
import { Text } from '../components/Text'
import { defaultSyncUrl, syncRuntime, useSyncSnapshot } from '../sync'
import { useColors } from '../theme'

const phaseLabel = {
  idle: 'Up to date',
  syncing: 'Syncing…',
  offline: 'Waiting for a connection',
  error: 'Will retry shortly',
  unauthorized: 'Signed out',
  stopped: 'Off',
}

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  return <Text fontSize={12} tone="muted">{`Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</Text>
}

function since(time: number | null) {
  if (!time) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`
  return new Date(time).toLocaleDateString()
}

function host(url: string) {
  return url.replace(/^https?:\/\//, '')
}

export function SyncScreen() {
  const colors = useColors()
  const { account, status, link } = useSyncSnapshot()
  const [custom, setCustom] = useState(false)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<'change' | 'delete' | null>(null)
  const [error, setError] = useState('')
  useEffect(() => () => syncRuntime.cancelLink(), [])

  async function run(action: () => Promise<void> | undefined) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View layout={{ flex: 1 }}>
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: 48, gap: 16 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 }} style={{ background: colors.surface, cornerRadius: 20 }}>
            <View layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
              <Icon source={cloudIcon} size={24} color={colors.ink} />
            </View>
            <View layout={{ flex: 1, gap: 5 }}>
              <Text weight="bold" fontSize={16}>{account ? phaseLabel[status.phase] : 'Pick up where you left off'}</Text>
              <Text fontSize={13} lineHeight={19} color={colors.muted}>
                {account
                  ? `Last synced ${since(status.lastSyncAt)}${status.pending ? ` · ${status.pending} waiting` : ''}`
                  : 'Watch progress and your watchlist follow you across phones, TVs and computers. Your videos never leave this device.'}
              </Text>
            </View>
          </View>

          {link ? (
            <View layout={{ padding: 18, gap: 12 }} style={{ background: colors.surface, cornerRadius: 20 }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Text weight="bold" fontSize={16}>Waiting for approval</Text>
                <Countdown until={link.expiresAt} />
              </View>
              <Text fontSize={13} color={colors.muted}>1 · On any phone or computer, open</Text>
              <Text fontSize={14}>{link.verificationUri}</Text>
              <Text fontSize={13} color={colors.muted}>2 · Sign in or create an account, then enter</Text>
              <Text weight="black" fontSize={30} textAlign="center">{link.userCode}</Text>
              <PrimaryButton label="Open on this phone" onPress={() => {
                void Linking.openURL(link.verificationUriComplete).catch(() => setError('Could not open the sign-in page.'))
              }} />
              <SecondaryButton label="Cancel" onPress={() => syncRuntime.cancelLink()} />
            </View>
          ) : account ? (
            <>
              <SettingsSectionLabel>Account</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow title={account.url === defaultSyncUrl ? 'Flux Sync' : 'Custom server'}
                  icon={account.url === defaultSyncUrl ? cloudIcon : serverIcon} subtitle={host(account.url)} value="Change"
                  onPress={busy ? undefined : () => setConfirmation('change')} />
                <SettingsRow title="Signed in with" value="Account" />
                <SettingsRow title="Linked" value={new Date(account.linkedAt).toLocaleDateString()} />
              </SettingsGroup>
              <PrimaryButton label={status.phase === 'unauthorized' ? 'Sign in again' : 'Sync now'}
                disabled={busy || status.phase === 'syncing'}
                onPress={() => void run(() => status.phase === 'unauthorized' ? syncRuntime.link(account.url) : syncRuntime.syncNow())} />
              <SecondaryButton label="Download everything again" disabled={busy || status.phase === 'unauthorized'} onPress={() => void run(() => syncRuntime.resync())} />
              <SettingsGroup>
                <SettingsRow title="Turn off sync on this device" subtitle="Signs this device out. Everything on it stays."
                  onPress={busy ? undefined : () => void run(() => syncRuntime.signOut())} />
                <SettingsRow title="Delete my synced data" danger
                  subtitle="Removes your progress and lists from the server and signs out every device."
                  onPress={busy ? undefined : () => setConfirmation('delete')} />
              </SettingsGroup>
            </>
          ) : (
            <>
              <SettingsSectionLabel>Sync server</SettingsSectionLabel>
              <SettingsGroup>
                <SettingsRow title="Flux Sync" subtitle={`Recommended · ${host(defaultSyncUrl)}`} icon={cloudIcon}
                  selected={!custom} onPress={busy ? undefined : () => setCustom(false)} />
                <SettingsRow title="Custom server" subtitle="Your own self-hosted Flux Sync or Flux Server" icon={serverIcon}
                  selected={custom} onPress={busy ? undefined : () => setCustom(true)} />
              </SettingsGroup>
              {custom ? (
                <View layout={{ paddingHorizontal: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                  <TextInput defaultValue={address} onTextChanged={(change) => setAddress(change.text)}
                    placeholder="https://sync.example.com" layout={{ height: 52 }} />
                </View>
              ) : null}
              <PrimaryButton label={busy ? 'Connecting…' : 'Sign in'} disabled={busy || (custom && !address.trim())}
                onPress={() => void run(() => syncRuntime.link(custom ? address : defaultSyncUrl))} />
              <View layout={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <Icon source={linkIcon} size={14} color={colors.muted} />
                <Text fontSize={12} lineHeight={18} tone="muted" layout={{ flex: 1 }}>
                  You will get a short code and a link to approve it from any browser. You can change the server at any time in Settings → Sync.
                </Text>
              </View>
            </>
          )}
          {error || status.error ? <Notice message={error || status.error || ''} /> : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={confirmation !== null} title={confirmation === 'delete' ? 'Delete synced data?' : 'Change sync server?'}
        onClose={() => setConfirmation(null)}>
        <View layout={{ padding: 12, gap: 12 }}>
          <Text fontSize={14} lineHeight={20} tone="muted">
            {confirmation === 'delete'
              ? 'This removes your synced progress and lists from the sync server and signs out every device. Data on this phone stays.'
              : 'This device signs out of its current sync server. Your progress and lists on this device stay.'}
          </Text>
          <PrimaryButton label={confirmation === 'delete' ? 'Delete' : 'Change server'} onPress={() => {
            const action = confirmation
            setConfirmation(null)
            void run(async () => {
              await syncRuntime.signOut(action === 'delete')
              if (action === 'change') {
                setCustom(true)
                setAddress('')
              }
            })
          }} />
          <SecondaryButton label="Cancel" onPress={() => setConfirmation(null)} />
        </View>
      </BottomSheet>
    </View>
  )
}
