import { ScrollView, ScrollViewContent, TextInput, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import { PrimaryButton, SecondaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import type { RootStackParamList } from '../navigation'
import { useApp } from '../state'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function ServerConnectScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { preferences, serverSession, serverStatus, serverError, connectServer, disconnectServer, refreshServer } = useApp()
  const [address, setAddress] = useState(preferences.serverUrl)
  const [auth, setAuth] = useState<'pairing' | 'password'>('pairing')
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('owner')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const connected = Boolean(serverSession) && serverStatus !== 'disconnected'

  const connect = async () => {
    if (!address.trim() || (auth === 'pairing' ? !code.trim() : !username.trim() || !password)) return
    setBusy(true)
    setMessage('')
    try {
      await connectServer(address, auth === 'pairing'
        ? { kind: 'pairing', code }
        : { kind: 'password', username, password })
      setMessage('Connected to Flux Server.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not connect to the server.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader
        title="Flux Server"
        subtitle="Connect this phone to the server running on your Mac or Linux machine."
        onBack={() => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 16 }}>
          {connected ? (
            <View layout={{ gap: 12, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
                  <Icon source={hardDriveIcon} size={19} color={colors.ink} />
                </View>
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={16} color={colors.ink}>
                    {(serverSession?.address ?? address).replace(/^https?:\/\//, '')}
                  </Text>
                  <Text weight="regular" fontSize={13} color={colors.muted}>{serverSession?.user.username ?? 'Flux Server'}</Text>
                </View>
                <View layout={{ width: 10, height: 10 }} style={{ background: colors.success, cornerRadius: 999 }} />
              </View>
              <Text weight="regular" fontSize={13} lineHeight={20} color={colors.muted}>
                Hybrid mode combines this server with folders on this device. The device copy is shown when a title exists in both places.
              </Text>
              <View layout={{ flexDirection: 'row', gap: 8 }}>
                {serverStatus !== 'connected' ? (
                  <View layout={{ flex: 1 }}>
                    <SecondaryButton
                      label={serverStatus === 'loading' ? 'Checking…' : 'Retry'}
                      disabled={serverStatus === 'loading'}
                      onPress={() => void refreshServer()}
                    />
                  </View>
                ) : null}
                <View layout={{ flex: 1 }}>
                  <SecondaryButton label="Disconnect" onPress={async () => { await disconnectServer(); setMessage('Disconnected.') }} />
                </View>
              </View>
            </View>
          ) : null}

          {!connected ? (
            <>
              <Field label="Server address" placeholder="https://192.168.1.20:8766" value={address} onChange={setAddress} />

              <View layout={{ flexDirection: 'row', padding: 4, gap: 2 }} style={{ background: colors.surface, cornerRadius: 999 }}>
                {([
                  ['pairing', 'Pairing code'],
                  ['password', 'Account'],
                ] as const).map(([value, label]) => {
                  const active = auth === value
                  return (
                    <Pressable
                      key={value}
                      onPress={() => setAuth(value)}
                      layout={{ flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center' }}
                      style={{ background: active ? colors.brand : undefined, cornerRadius: 999 }}
                    >
                      <Text weight="medium" fontSize={13} color={active ? colors.onBrand : colors.muted}>{label}</Text>
                    </Pressable>
                  )
                })}
              </View>

              {auth === 'pairing' ? (
                <>
                  <Field label="Pairing code" placeholder="123456" value={code} onChange={setCode} />
                  <Text weight="regular" fontSize={12} lineHeight={18} color={colors.muted}>
                    Create a code in the server’s Settings → Devices panel.
                  </Text>
                </>
              ) : (
                <>
                  <Field label="Username" placeholder="owner" value={username} onChange={setUsername} />
                  <Field label="Password" placeholder="Password" value={password} onChange={setPassword} />
                </>
              )}

              <PrimaryButton
                label={busy || serverStatus === 'loading' ? 'Connecting…' : 'Connect'}
                disabled={busy || serverStatus === 'loading'}
                onPress={() => void connect()}
              />
            </>
          ) : null}
          {message || serverError ? <Notice message={message || serverError} /> : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

function Field({
  label,
  placeholder,
  value,
  onChange,
}: {
  label?: string
  placeholder: string
  value: string
  onChange: (value: string) => void
}) {
  const colors = useColors()
  return (
    <View layout={{ gap: 6 }}>
      {label ? <Text weight="medium" fontSize={13} color={colors.muted}>{label}</Text> : null}
      <View layout={{ minHeight: 52, justifyContent: 'center', paddingHorizontal: 14 }} style={{ background: colors.surface, cornerRadius: 14 }}>
        <TextInput
          defaultValue={value}
          placeholder={placeholder}
          onTextChanged={(change) => onChange(change.text)}
          layout={{ minHeight: 52 }}
        />
      </View>
    </View>
  )
}
