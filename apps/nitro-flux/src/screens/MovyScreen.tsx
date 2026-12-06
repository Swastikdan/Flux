import { Platform } from 'nitro-ui-core'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useEffect, useState } from 'react'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Toggle } from '@/components/Toggle'
import { Text } from '@/components/Text'
import { getTitle } from '@/data/catalog'
import { nativeLibrary, type LibraryFolderKind } from '@/local-library'
import {
  accountCreationBackoff,
  quotaLabel,
  replacementsToday,
  resetAccountCreationBackoff,
  type AccountBackoff,
} from '@/movy/account'
import { movyMedia, movyOptions, type MovyMedia, type MovyOption, type MovyQuota } from '@/movy/api'
import { useMovy } from '@/movy/provider'
import type { RootStackParamList } from '@/navigation'
import { useApp } from '@/state'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>
type ScreenMode = 'downloads' | 'download-accounts'

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

export function MovySettingsScreen({ page }: { page: ScreenMode }) {
  const navigation = useNavigation<Stack>()
  const movy = useMovy()
  const { preferences, setPreference } = useApp()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [backoff, setBackoff] = useState<AccountBackoff>(() => accountCreationBackoff())
  const [replacements, setReplacements] = useState(() => replacementsToday())
  const accounts = page === 'download-accounts'
  const now = Date.now()

  useEffect(() => {
    setBackoff(accountCreationBackoff())
    setReplacements(replacementsToday())
  }, [movy.accounts])

  const run = async (action: () => void | Promise<void>) => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { await action() } catch (error) { setMessage(errorMessage(error)) } finally { setBusy(false) }
  }

  const create = () => run(async () => {
    try {
      await movy.createAccount()
      setMessage('Account created. Save the password below.')
    } finally {
      setBackoff(accountCreationBackoff())
      setReplacements(replacementsToday())
    }
  })

  const signIn = () => run(async () => {
    const raw = await nativeLibrary().movyCredentials()
    if (!raw) return
    const form = JSON.parse(raw) as { username: string; password: string }
    await movy.signIn(form.username, form.password)
  })

  const backingOff = backoff.until > now
  const backoffValue = backingOff
    ? `Paused · ${Math.max(1, Math.ceil((backoff.until - now) / 60_000))} min`
    : backoff.failures ? `${backoff.failures} recent failures` : 'Ready'

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title={accounts ? 'Download accounts' : 'Online downloads'} onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 12 }}>
          {Platform.OS !== 'android' ? <Notice message="Online downloads are available on Android." /> : accounts ? <>
            <SettingsGroup>
              {movy.accounts.length ? movy.accounts.map((entry) => (
                <SettingsRow key={entry.username} title={entry.username}
                  value={movy.active?.username === entry.username ? `Active · ${quotaLabel(entry.quota)}` : quotaLabel(entry.quota)}
                  onPress={movy.active?.username === entry.username ? undefined : () => void run(() => movy.selectAccount(entry.username))}>
                  <SecondaryButton label="Remove" disabled={busy} onPress={() => void run(() => movy.removeAccount(entry.username))} />
                </SettingsRow>
              )) : <SettingsRow title="No download account" />}
            </SettingsGroup>
            {movy.active?.generatedPassword ? (
              <SettingsGroup>
                <SettingsRow title="Username" value={movy.active.username} />
                <SettingsRow title="Password" value={movy.active.generatedPassword} />
              </SettingsGroup>
            ) : null}
            <PrimaryButton label={busy ? 'Creating account…' : 'Create a Movy account'} disabled={busy} onPress={() => void create()} />
            <SecondaryButton label="Sign in to Movy" disabled={busy} onPress={() => void signIn()} />
            <SettingsSectionLabel>Automatic accounts</SettingsSectionLabel>
            <SettingsGroup>
              <SettingsRow title="Create when the quota runs out">
                <Toggle value={preferences.movyAutoCreateAccount} onValueChange={(value) => setPreference('movyAutoCreateAccount', value)} />
              </SettingsRow>
              {preferences.movyAutoCreateAccount ? <>
                <SettingsRow title="Accounts per 24 hours" value={`${replacements} of ${preferences.movyAccountCap} used`}
                  onPress={() => setPreference('movyAccountCap', preferences.movyAccountCap === 1 ? 2 : preferences.movyAccountCap === 2 ? 3 : 1)} />
                <SettingsRow title="Request backoff" value={backoffValue}
                  onPress={backoff.failures ? () => { resetAccountCreationBackoff(); setBackoff(accountCreationBackoff()) } : undefined} />
              </> : null}
            </SettingsGroup>
          </> : <>
            <SettingsGroup>
              <SettingsRow title="Movy account" value={movy.active?.username} navigation onPress={() => navigation.push('SettingsPage', { page: 'download-accounts' })} />
              {(['movies', 'tv'] as const).map((kind) => (
                <SettingsRow key={kind} title={kind === 'movies' ? 'Movie download folder' : 'TV download folder'}
                  value={movy.locations[kind]?.name ?? 'Choose folder'} onPress={() => void run(() => movy.chooseFolder(kind))} />
              ))}
              <SettingsRow title="Download over Wi-Fi only">
                <Toggle value={preferences.downloadsOnWifiOnly} onValueChange={(value) => setPreference('downloadsOnWifiOnly', value)} />
              </SettingsRow>
              <SettingsRow title="Preferred quality" value={preferences.downloadQuality} onPress={() => setPreference(
                'downloadQuality', preferences.downloadQuality === '1080p' ? '4K' : preferences.downloadQuality === '4K' ? '720p' : '1080p',
              )} />
            </SettingsGroup>
            {movy.downloads.length ? movy.downloads.map((entry) => (
              <View key={entry.key} layout={{ padding: 14, gap: 8 }} style={{ background: colors.surface, cornerRadius: 14 }}>
                <Text weight="bold" fontSize={15} color={colors.ink}>{entry.name}</Text>
                <Text fontSize={13} color={colors.muted}>{entry.quality} · {
                  entry.state === 'active' ? `${entry.progress ?? 0}%` :
                    { waiting: 'Waiting for transfer', saving: 'Saving to library', completed: 'In your library', failed: entry.error ?? 'Failed' }[entry.state]
                }</Text>
                {entry.state === 'failed' ? <SecondaryButton label="Retry transfer" disabled={busy} onPress={() => void run(() => movy.retry(entry.key))} /> : null}
                <SecondaryButton label={entry.state === 'completed' ? 'Remove from history' : 'Cancel download'}
                  disabled={busy || entry.state === 'saving'} onPress={() => void run(() => movy.remove(entry.key))} />
              </View>
            )) : <Text fontSize={14} color={colors.muted}>No downloads yet.</Text>}
          </>}
          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

export function DownloadTitleScreen({ route }: { route: { params: RootStackParamList['DownloadTitle'] } }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const movy = useMovy()
  const { isHidden, isFamilyAllowed, preferences } = useApp()
  const { id, season, episode } = route.params
  const title = getTitle(id)
  const allowed = title && !isHidden(id) && isFamilyAllowed(title)
  const kind: LibraryFolderKind = title?.kind === 'series' ? 'tv' : 'movies'
  const location = movy.locations[kind]
  const account = movy.active
  const [choices, setChoices] = useState<{ media: MovyMedia; options: MovyOption[]; quota?: MovyQuota }>()
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    setChoices(undefined)
    if (Platform.OS !== 'android' || !title?.tmdbId || !allowed || !account) return
    let active = true
    setMessage('')
    setLoading(true)
    void movyMedia(title, season, episode).then(async (media) => ({ media, ...await movyOptions(account, media) }))
      .then((result) => { if (active) setChoices(result) })
      .catch((error) => { if (active) setMessage(errorMessage(error)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [title, allowed, account, season, episode, retry])

  const label = title?.kind === 'series' ? `${title.name} · S${season}E${episode}` : title?.name
  const preferred = preferences.downloadQuality === '4K' ? /4k|2160/i : new RegExp(preferences.downloadQuality, 'i')
  const options = [...(choices?.options ?? [])].sort((a, b) => Number(preferred.test(b.quality)) - Number(preferred.test(a.quality)))

  const create = async () => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      await movy.createAccount()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const start = async (quality: string) => {
    if (!choices || busy) return
    setBusy(true)
    setMessage('')
    try {
      await movy.start(choices.media, quality)
      navigation.replace('SettingsPage', { page: 'downloads' })
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Download" subtitle={label} onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 12 }}>
          {!allowed || Platform.OS !== 'android' ? <Notice message="Download is unavailable." /> : !account ? <>
            <PrimaryButton label={busy ? 'Creating account…' : 'Create a Movy account'} disabled={busy} onPress={() => void create()} />
            <SecondaryButton label="Sign in to Movy" disabled={busy} onPress={() => navigation.push('SettingsPage', { page: 'download-accounts' })} />
          </> : <>
            <SecondaryButton label={location ? `Save to ${location.name}` : 'Choose download folder'}
              disabled={busy} onPress={() => void movy.chooseFolder(kind).catch((error) => setMessage(errorMessage(error)))} />
            {loading ? <Text color={colors.muted}>Checking available downloads…</Text> : null}
            {choices?.quota ? <Text color={colors.muted}>{`${choices.quota.remaining} of ${choices.quota.limit} downloads remaining`}</Text> : null}
            {choices && !options.length ? <Notice message="Movy has no available download for this title." /> : null}
            {options.map((option) => (
              <PrimaryButton key={option.quality} label={option.size ? `${option.quality} · ${option.size}` : option.quality}
                disabled={busy || !location} onPress={() => void start(option.quality)} />
            ))}
            {message && !choices ? <SecondaryButton label="Retry" onPress={() => setRetry((n) => n + 1)} /> : null}
          </>}
          {message ? <Notice message={message} /> : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
