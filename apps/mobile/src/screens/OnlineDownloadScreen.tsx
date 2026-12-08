import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useEffect, useRef, useState } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import cloudIcon from '@/assets/icons/cloud.svg'
import downloadIcon from '@/assets/icons/download.svg'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { FluxSpinner } from '@/components/PullToRefresh'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import type { RootStackParamList } from '@/navigation'
import {
  downloadAccount, onlineDownloadOptions, queueOnlineDownload, signInDownloadAccount, signOutDownloadAccount,
} from '@/online-downloads'
import { useColors } from '@/theme'

export function OnlineDownloadScreen({ route }: { route: { params: RootStackParamList['OnlineDownload'] } }) {
  const ref = route.params
  const batchEpisodes = ref.episodes && ref.episodes.length > 0 ? ref.episodes : null
  const optionsRef = batchEpisodes
    ? { ...ref, season: batchEpisodes[0]!.season, episode: batchEpisodes[0]!.episode }
    : ref
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const [account, setAccount] = useState(downloadAccount)
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof onlineDownloadOptions>>>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [queueProgress, setQueueProgress] = useState('')
  const acting = useRef(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!account) return
    let live = true
    setChoice(undefined)
    setMessage('')
    void onlineDownloadOptions(account, optionsRef).then((result) => {
      if (live) setChoice(result)
    }).catch((error: unknown) => {
      if (live) setMessage(error instanceof Error ? error.message : 'Could not load download options.')
    })
    return () => { live = false }
  }, [account, ref.tmdbId, ref.season, ref.episode, batchEpisodes?.length, attempt])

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
      setQueueProgress('')
    }
  }
  const openAccount = (create: boolean) => act(async () => {
    const next = await signInDownloadAccount(create)
    if (next) setAccount(next)
  })

  const queueQuality = (quality: string) => act(async () => {
    if (!account || !choice) return
    if (!batchEpisodes) {
      await queueOnlineDownload(account, { ...ref, imdbId: choice.imdbId }, quality)
      navigation.replace('Downloads')
      return
    }
    let queued = 0
    for (let i = 0; i < batchEpisodes.length; i += 1) {
      const ep = batchEpisodes[i]!
      setQueueProgress(`Queueing ${i + 1} of ${batchEpisodes.length} (S${ep.season} E${ep.episode})…`)
      const epRef = { ...ref, season: ep.season, episode: ep.episode, imdbId: choice.imdbId }
      const epOptions = i === 0 ? choice : await onlineDownloadOptions(account, epRef)
      const matched = epOptions.options.find((opt) => opt.quality === quality)?.quality ?? epOptions.options[0]?.quality
      if (!matched) continue
      await queueOnlineDownload(account, { ...epRef, imdbId: epOptions.imdbId }, matched)
      queued += 1
    }
    if (!queued) throw new Error('No downloadable files were available for the selected episodes.')
    navigation.replace('Downloads')
  })

  const subtitle = batchEpisodes
    ? `${ref.title} · ${batchEpisodes.length} ${batchEpisodes.length === 1 ? 'episode' : 'episodes'}`
    : ref.mediaType === 'tv' && ref.season != null && ref.episode != null
      ? `${ref.title} · S${ref.season} E${ref.episode}`
      : ref.title

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Download" subtitle={subtitle} onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 14 }}>
          {message ? <Notice message={message} tone="danger" /> : null}
          {account ? (
            <>
              <SettingsGroup>
                <SettingsRow
                  title={account.username}
                  subtitle={choice?.remaining == null
                    ? 'Movy download account'
                    : `${choice.remaining} ${choice.remaining === 1 ? 'download' : 'downloads'} remaining`}
                  icon={cloudIcon}
                  last
                />
              </SettingsGroup>

              {queueProgress ? (
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 }} style={{ background: colors.surface, cornerRadius: 20 }}>
                  <FluxSpinner size={22} />
                  <Text weight="medium" fontSize={14} color={colors.ink} layout={{ flex: 1 }}>{queueProgress}</Text>
                </View>
              ) : null}

              {!choice && !message ? (
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 }} style={{ background: colors.surface, cornerRadius: 20 }}>
                  <FluxSpinner size={22} />
                  <Text weight="medium" fontSize={14} color={colors.muted}>Loading download options…</Text>
                </View>
              ) : null}

              {choice?.options.length ? (
                <>
                  <SettingsSectionLabel>
                    {batchEpisodes ? `Choose quality for ${batchEpisodes.length} episodes` : 'Choose quality'}
                  </SettingsSectionLabel>
                  <SettingsGroup>
                    {choice.options.map((option, index) => (
                      <SettingsRow
                        key={option.quality}
                        title={option.quality}
                        subtitle={batchEpisodes ? undefined : option.size}
                        value={batchEpisodes && option.size ? `~${option.size} / ep` : undefined}
                        icon={downloadIcon}
                        navigation
                        onPress={busy || choice.remaining === 0 ? undefined : () => void queueQuality(option.quality)}
                        last={index === choice.options.length - 1}
                      />
                    ))}
                  </SettingsGroup>
                </>
              ) : null}

              {choice && !choice.options.length ? <Notice message="No download options are available for this title." /> : null}
              {!choice && message ? <SecondaryButton label="Retry" onPress={() => setAttempt((value) => value + 1)} /> : null}
              <SecondaryButton label="Switch Movy account" disabled={busy} onPress={() => void act(async () => {
                signOutDownloadAccount()
                setAccount(undefined)
              })} />
            </>
          ) : (
            <>
              <View layout={{ gap: 12, padding: 18 }} style={{ background: colors.surface, cornerRadius: 20 }}>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
                    <Icon source={checkIcon} size={18} color={colors.ink} />
                  </View>
                  <View layout={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" fontSize={16} color={colors.ink}>Download account</Text>
                    <Text weight="regular" fontSize={13} lineHeight={18} color={colors.muted}>
                      Create an automatic account in one tap, or sign in with an existing Movy account.
                    </Text>
                  </View>
                </View>
              </View>
              <PrimaryButton
                label={busy ? 'Creating account…' : 'Create Movy account'}
                disabled={busy}
                onPress={() => void openAccount(true)}
              />
              <SecondaryButton label="Sign in to Movy" disabled={busy} onPress={() => void openAccount(false)} />
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
