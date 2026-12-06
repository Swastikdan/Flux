import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, View } from 'nitro-ui-renderer'
import { useEffect, useRef, useState } from 'react'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { PageHeader } from '@/components/Screen'
import { Text } from '@/components/Text'
import type { RootStackParamList } from '@/navigation'
import {
  downloadAccount, onlineDownloadOptions, queueOnlineDownload, signInDownloadAccount, signOutDownloadAccount,
} from '@/online-downloads'
import { useColors } from '@/theme'

export function OnlineDownloadScreen({ route }: { route: { params: RootStackParamList['OnlineDownload'] } }) {
  const ref = route.params
  const colors = useColors()
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const [account, setAccount] = useState(downloadAccount)
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof onlineDownloadOptions>>>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const acting = useRef(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!account) return
    let live = true
    setChoice(undefined)
    setMessage('')
    void onlineDownloadOptions(account, ref).then((result) => {
      if (live) setChoice(result)
    }).catch((error: unknown) => {
      if (live) setMessage(error instanceof Error ? error.message : 'Could not load download options.')
    })
    return () => { live = false }
  }, [account, ref, attempt])

  const act = async (operation: () => Promise<void>) => {
    if (acting.current) return
    acting.current = true
    setBusy(true)
    setMessage('')
    try {
      await operation()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The download could not be started.')
    } finally {
      acting.current = false
      setBusy(false)
    }
  }
  const openAccount = (create: boolean) => act(async () => {
    const next = await signInDownloadAccount(create)
    if (next) setAccount(next)
  })
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Download" onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ padding: 20, gap: 12 }}>
          <Text weight="bold" color={colors.ink}>{ref.title}</Text>
          {message ? <Text color={colors.muted}>{message}</Text> : null}
          {account ? (
            <>
              <Text color={colors.muted}>
                {choice?.remaining == null ? account.username : `${account.username} · ${choice.remaining} downloads left`}
              </Text>
              {choice?.options.map((option) => <PrimaryButton key={option.quality}
                label={option.size ? `${option.quality} · ${option.size}` : option.quality}
                disabled={busy || choice.remaining === 0}
                onPress={() => void act(async () => {
                  await queueOnlineDownload(account, { ...ref, imdbId: choice.imdbId }, option.quality)
                  navigation.replace('Downloads')
                })} />)}
              {choice && !choice.options.length ? <Text color={colors.muted}>No download options for this title.</Text> : null}
              {!choice && !message ? <Text color={colors.muted}>Loading download options…</Text> : null}
              {!choice && message ? <SecondaryButton label="Retry" onPress={() => setAttempt((value) => value + 1)} /> : null}
              <SecondaryButton label="Sign out of Movy" disabled={busy} onPress={() => void act(async () => {
                signOutDownloadAccount()
                setAccount(undefined)
              })} />
            </>
          ) : (
            <>
              <PrimaryButton label="Sign in to Movy" disabled={busy} onPress={() => void openAccount(false)} />
              <SecondaryButton label="Create Movy account" disabled={busy} onPress={() => void openAccount(true)} />
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
