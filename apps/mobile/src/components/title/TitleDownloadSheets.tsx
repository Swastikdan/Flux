import { View } from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import closeIcon from '@/assets/icons/close.svg'
import cloudIcon from '@/assets/icons/cloud.svg'
import downloadIcon from '@/assets/icons/download.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import trashIcon from '@/assets/icons/trash.svg'
import { Chip, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { Pressable } from '@/components/Pressable'
import { FluxSpinner } from '@/components/PullToRefresh'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import {
  episodesFor,
  getTitle,
  mergeHybridEpisodes,
  type Episode,
  type SeasonInfo,
  type Title,
} from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import type { OnlineDownloadRouteParams } from '@/navigation'
import { downloadPercent, parseOfflineKey } from '@/offline-downloads'
import { loadOnlineSeason, onlineId } from '@/online'
import {
  downloadAccount,
  onlineDownloadOptions,
  queueOnlineDownload,
  signInDownloadAccount,
  signOutDownloadAccount,
} from '@/online-downloads'
import type { OfflineDownload } from '@/server/downloads'
import { alphaColor, useColors } from '@/theme'

function RoundAction({
  icon,
  color,
  size = 36,
  iconSize = 16,
  haptic = 'light',
  onPress,
}: {
  icon: Parameters<typeof Icon>[0]['source']
  color: string
  size?: number
  iconSize?: number
  haptic?: 'light' | 'medium'
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic={haptic}
      pressScale={0.94}
      layout={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      style={{ background: colors.tonal, cornerRadius: 999 }}
    >
      <Icon source={icon} size={iconSize} color={color} />
    </Pressable>
  )
}

function ProgressTrack({ percent, paused, trackColor }: { percent: number; paused: boolean; trackColor: string }) {
  const colors = useColors()
  return (
    <View layout={{ height: 4, overflow: 'hidden' }} style={{ background: trackColor, cornerRadius: 999 }}>
      <View
        layout={{ height: 4, width: `${Math.max(4, percent)}%` }}
        style={{ background: paused ? colors.muted : colors.brand, cornerRadius: 999 }}
      />
    </View>
  )
}

export function TitleDownloadCard({
  kind,
  downloads,
  movieDownload,
  canEditQuality,
  onPause,
  onResume,
  onCancel,
  onEditMovie,
  onManage,
}: {
  kind: 'movie' | 'series'
  downloads: OfflineDownload[]
  movieDownload?: OfflineDownload
  canEditQuality: boolean
  onPause: (key: string) => void
  onResume: (item: OfflineDownload) => void
  onCancel: (key: string) => void
  onEditMovie?: () => void
  onManage: () => void
}) {
  const colors = useColors()
  const active = downloads.filter((item) => item.status === 'queued' || item.status === 'downloading')
  const paused = downloads.filter((item) => item.status === 'paused')
  const completed = downloads.filter((item) => item.status === 'completed' && Boolean(item.uri))
  const failed = downloads.filter((item) => item.status === 'failed')

  if (kind === 'movie' && movieDownload) {
    const percent = downloadPercent(movieDownload)
    const isDownloading = movieDownload.status === 'downloading'
    const isQueued = movieDownload.status === 'queued'
    const isPaused = movieDownload.status === 'paused'
    const isCompleted = movieDownload.status === 'completed' && Boolean(movieDownload.uri)
    const isFailed = movieDownload.status === 'failed'
    const statusLabel = isDownloading
      ? (percent > 0 ? `Downloading · ${percent}%` : 'Downloading…')
      : isPaused
        ? (percent > 0 ? `Paused · ${percent}%` : 'Paused')
        : isQueued
          ? 'Download queued'
          : isCompleted
            ? 'Available offline'
            : movieDownload.error || 'Download failed'

    return (
      <View layout={{ gap: 10, padding: 14 }} style={{ background: colors.surface, cornerRadius: 18 }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: isFailed ? alphaColor(colors.danger, 0.16) : colors.elevated, cornerRadius: 999 }}
          >
            <Icon
              source={isCompleted ? checkIcon : isPaused ? pauseIcon : downloadIcon}
              size={18}
              color={isFailed ? colors.danger : isCompleted ? colors.brand : colors.ink}
            />
          </View>
          <View layout={{ flex: 1, gap: 2 }}>
            <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{statusLabel}</Text>
            <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>{movieDownload.name}</Text>
          </View>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {isDownloading || isQueued || isPaused ? (
              <RoundAction
                icon={isPaused ? playIcon : pauseIcon}
                color={colors.ink}
                onPress={() => (isPaused ? onResume(movieDownload) : onPause(movieDownload.key))}
              />
            ) : null}
            {canEditQuality && onEditMovie ? (
              <RoundAction icon={slidersIcon} color={colors.ink} onPress={onEditMovie} />
            ) : null}
            <RoundAction
              icon={isCompleted || isFailed ? trashIcon : closeIcon}
              color={colors.danger}
              haptic="medium"
              onPress={() => onCancel(movieDownload.key)}
            />
          </View>
        </View>
        {isDownloading || isQueued || isPaused ? (
          <ProgressTrack percent={percent} paused={isPaused} trackColor={colors.elevated} />
        ) : null}
      </View>
    )
  }

  const pending = [...active, ...paused]
  const avgPercent = pending.length > 0
    ? Math.round(pending.reduce((sum, item) => sum + downloadPercent(item), 0) / pending.length)
    : 100
  const headline = active.length > 0
    ? `Downloading ${active.length} ${active.length === 1 ? 'episode' : 'episodes'} · ${avgPercent}%`
    : paused.length > 0
      ? `Paused · ${paused.length} ${paused.length === 1 ? 'episode' : 'episodes'} (${avgPercent}%)`
      : completed.length > 0
        ? `${completed.length} ${completed.length === 1 ? 'episode' : 'episodes'} offline`
        : `${failed.length} ${failed.length === 1 ? 'download' : 'downloads'} failed`

  return (
    <View layout={{ gap: 10, padding: 14 }} style={{ background: colors.surface, cornerRadius: 18 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}
          style={{ background: colors.elevated, cornerRadius: 999 }}
        >
          <Icon
            source={active.length > 0 ? downloadIcon : paused.length > 0 ? pauseIcon : checkIcon}
            size={18}
            color={completed.length > 0 && pending.length === 0 ? colors.brand : colors.ink}
          />
        </View>
        <View layout={{ flex: 1, gap: 2 }}>
          <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{headline}</Text>
          <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
            {completed.length > 0 && pending.length > 0
              ? `${completed.length} ready offline`
              : 'Tap Manage to edit or cancel'}
          </Text>
        </View>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {active.length > 0 ? (
            <RoundAction
              icon={pauseIcon}
              color={colors.ink}
              onPress={() => { for (const item of active) onPause(item.key) }}
            />
          ) : paused.length > 0 ? (
            <RoundAction
              icon={playIcon}
              color={colors.ink}
              onPress={() => { for (const item of paused) onResume(item) }}
            />
          ) : null}
          <Pressable
            onPress={onManage}
            haptic="light"
            pressScale={0.95}
            layout={{ height: 36, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: colors.tonal, cornerRadius: 999 }}
          >
            <Text weight="bold" fontSize={12.5} color={colors.ink}>Manage</Text>
          </Pressable>
        </View>
      </View>
      {pending.length > 0 ? (
        <ProgressTrack percent={avgPercent} paused={active.length === 0} trackColor={colors.elevated} />
      ) : null}
    </View>
  )
}

export function TitleDownloadsSheet({
  downloads,
  canDownloadOnline,
  canDownloadMore,
  onPause,
  onResume,
  onCancel,
  onEditQuality,
  onDownloadMore,
}: {
  downloads: OfflineDownload[]
  canDownloadOnline: boolean
  canDownloadMore: boolean
  onPause: (key: string) => void
  onResume: (item: OfflineDownload) => void
  onCancel: (key: string) => void
  onEditQuality: (item: OfflineDownload) => void
  onDownloadMore: () => void
}) {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: 8, gap: 12, paddingBottom: 8 }}>
      <SettingsGroup>
        {downloads.map((item) => {
          const percent = downloadPercent(item)
          const isActive = item.status === 'downloading' || item.status === 'queued'
          const isPaused = item.status === 'paused'
          const isCompleted = item.status === 'completed' && Boolean(item.uri)
          const canEditItem = canDownloadOnline && parseOfflineKey(item.key)?.kind === 'movy'
          const statusText = item.error || (item.status === 'downloading'
            ? (percent > 0 ? `Downloading · ${percent}%` : 'Downloading…')
            : isPaused
              ? (percent > 0 ? `Paused · ${percent}%` : 'Paused')
              : item.status === 'queued'
                ? 'Queued'
                : 'Available offline')
          return (
            <View
              key={item.key}
              layout={{ gap: 8, paddingHorizontal: 14, paddingVertical: 12 }}
              style={{ background: colors.elevated, cornerRadius: 6 }}
            >
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{item.name}</Text>
                  <Text weight="regular" fontSize={12} color={item.error ? colors.danger : colors.muted} numberOfLines={1}>
                    {statusText}
                  </Text>
                </View>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {isActive || isPaused ? (
                    <RoundAction
                      icon={isPaused ? playIcon : pauseIcon}
                      color={colors.ink}
                      size={34}
                      iconSize={15}
                      onPress={() => (isPaused ? onResume(item) : onPause(item.key))}
                    />
                  ) : null}
                  {canEditItem ? (
                    <RoundAction
                      icon={slidersIcon}
                      color={colors.ink}
                      size={34}
                      iconSize={15}
                      onPress={() => onEditQuality(item)}
                    />
                  ) : null}
                  <RoundAction
                    icon={isCompleted || item.status === 'failed' ? trashIcon : closeIcon}
                    color={colors.danger}
                    size={34}
                    iconSize={15}
                    haptic="medium"
                    onPress={() => onCancel(item.key)}
                  />
                </View>
              </View>
              {isActive || isPaused ? (
                <ProgressTrack percent={percent} paused={isPaused} trackColor={colors.surface} />
              ) : null}
            </View>
          )
        })}
      </SettingsGroup>
      {canDownloadMore ? (
        <SecondaryButton label="Download more episodes" icon={downloadIcon} onPress={onDownloadMore} />
      ) : null}
    </View>
  )
}

export function SeriesDownloadSheet({
  title,
  seasonOptions,
  initialSeason,
  canDownloadServer,
  canDownloadOnline,
  online,
  busy,
  onSyncTitle,
  onDownloadServer,
  onDownloadOnline,
}: {
  title: Title
  seasonOptions: SeasonInfo[]
  initialSeason: number
  canDownloadServer: boolean
  canDownloadOnline: boolean
  online: boolean
  busy: boolean
  onSyncTitle: (next: Title) => void
  onDownloadServer: (items: Array<{ fileId: number; label: string; season: number; episode: number }>) => void
  onDownloadOnline: (items: Array<{ season: number; episode: number; name: string }>) => void
}) {
  const colors = useColors()
  const seasons = seasonOptions.length ? seasonOptions : [{ number: initialSeason, episodes: 0, year: title.year }]
  const [dlSeason, setDlSeason] = useState(initialSeason)
  const [pickedIds, setPickedIds] = useState<string[]>([])
  const [loadingSeason, setLoadingSeason] = useState(false)
  const [seasonError, setSeasonError] = useState('')
  const [onlineSeasonCache, setOnlineSeasonCache] = useState<Record<number, Episode[]>>({})

  useEffect(() => {
    setDlSeason(initialSeason)
    setPickedIds([])
  }, [initialSeason])

  useEffect(() => {
    const wantsOnlineEpisodes = (title.source === 'online' || (canDownloadOnline && title.tmdbId > 0)) && online
    if (!wantsOnlineEpisodes) return
    const targetId = title.source === 'online' ? title.id : onlineId('tv', title.tmdbId)
    const targetTitle = getTitle(targetId)
    if (targetTitle?.onlineSeasonsLoaded?.includes(dlSeason)) {
      const loaded = targetTitle.onlineEpisodes?.[dlSeason]
      if (loaded?.length) setOnlineSeasonCache((prev) => ({ ...prev, [dlSeason]: loaded }))
      return
    }
    let live = true
    setLoadingSeason(true)
    setSeasonError('')
    void loadOnlineSeason(targetTitle ?? { id: targetId, runtime: title.runtime, posterPath: title.posterPath }, dlSeason)
      .then((loaded) => {
        if (!live) return
        setOnlineSeasonCache((prev) => ({ ...prev, [dlSeason]: loaded }))
        if (title.source === 'online') {
          const next = getTitle(title.id)
          if (next) onSyncTitle(next)
        }
      })
      .catch(() => {
        if (live) setSeasonError('Could not load episodes for this season.')
      })
      .finally(() => {
        if (live) setLoadingSeason(false)
      })
    return () => { live = false }
  }, [title, dlSeason, online, canDownloadOnline, onSyncTitle])

  const seasonEpisodes = useMemo(() => {
    const base = episodesFor(title, dlSeason)
    const remote = onlineSeasonCache[dlSeason]
    if (title.source !== 'online' && canDownloadOnline && remote?.length) {
      return mergeHybridEpisodes(base, remote)
    }
    return base
  }, [title, dlSeason, canDownloadOnline, onlineSeasonCache])
  const serverTargets = useMemo(
    () => seasonEpisodes.filter((ep) => typeof ep.fileId === 'number'),
    [seasonEpisodes],
  )
  const useServer = canDownloadServer && serverTargets.length > 0
  const targets = useServer ? serverTargets : canDownloadOnline ? seasonEpisodes : []

  const toggleEpisode = (id: string) => {
    triggerHaptic('selection')
    setPickedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  const startDownload = (chosen: typeof targets) => {
    if (!chosen.length || busy) return
    if (useServer) {
      onDownloadServer(
        chosen
          .filter((ep): ep is typeof ep & { fileId: number } => typeof ep.fileId === 'number')
          .map((ep) => ({
            fileId: ep.fileId,
            label: `${title.name} · S${ep.season} E${ep.episode} · ${ep.name}`,
            season: ep.season,
            episode: ep.episode,
          })),
      )
      return
    }
    onDownloadOnline(chosen.map((ep) => ({ season: ep.season, episode: ep.episode, name: ep.name })))
  }

  const selectedTargets = targets.filter((ep) => pickedIds.includes(ep.id))
  const allSelected = targets.length > 0 && selectedTargets.length === targets.length

  return (
    <View layout={{ paddingHorizontal: 8, gap: 14, paddingBottom: 8 }}>
      {seasons.length > 1 ? (
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {seasons.map((entry) => (
            <Chip
              key={entry.number}
              label={`Season ${entry.number}`}
              selected={entry.number === dlSeason}
              onPress={() => {
                setDlSeason(entry.number)
                setPickedIds([])
              }}
            />
          ))}
        </View>
      ) : null}

      {loadingSeason ? (
        <View layout={{ paddingVertical: 20, alignItems: 'center', gap: 10 }}>
          <FluxSpinner size={26} />
          <Text fontSize={13} color={colors.muted}>{`Loading Season ${dlSeason}…`}</Text>
        </View>
      ) : seasonError ? (
        <Notice message={seasonError} tone="danger" />
      ) : targets.length === 0 ? (
        <Notice message={`No downloadable episodes found for Season ${dlSeason}.`} />
      ) : (
        <>
          <PrimaryButton
            label={busy ? 'Queueing…' : `Download full Season ${dlSeason} (${targets.length})`}
            icon={downloadIcon}
            disabled={busy}
            onPress={() => startDownload(targets)}
          />

          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2 }}>
            <SettingsSectionLabel>{`Or choose episodes · Season ${dlSeason}`}</SettingsSectionLabel>
            <Pressable
              onPress={() => {
                triggerHaptic('selection')
                setPickedIds(allSelected ? [] : targets.map((ep) => ep.id))
              }}
              layout={{ paddingHorizontal: 8, paddingVertical: 6 }}
            >
              <Text weight="bold" fontSize={12.5} color={colors.brand}>
                {allSelected ? 'Clear' : 'Select all'}
              </Text>
            </Pressable>
          </View>

          <SettingsGroup>
            {targets.map((ep, index) => (
              <SettingsRow
                key={ep.id}
                title={`E${ep.episode} · ${ep.name}`}
                subtitle={ep.runtime ? `${ep.runtime} min` : undefined}
                selected={pickedIds.includes(ep.id)}
                onPress={() => toggleEpisode(ep.id)}
                last={index === targets.length - 1}
              />
            ))}
          </SettingsGroup>

          {selectedTargets.length > 0 ? (
            <PrimaryButton
              label={busy
                ? 'Queueing…'
                : `Download ${selectedTargets.length} ${selectedTargets.length === 1 ? 'episode' : 'episodes'}`}
              icon={downloadIcon}
              disabled={busy}
              onPress={() => startDownload(selectedTargets)}
            />
          ) : null}
        </>
      )}
    </View>
  )
}

export function InlineOnlineDownloadSheet({
  target,
  onQueued,
}: {
  target: OnlineDownloadRouteParams
  onQueued: () => void
}) {
  const colors = useColors()
  const [account, setAccount] = useState(downloadAccount)
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof onlineDownloadOptions>>>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [queueProgress, setQueueProgress] = useState('')
  const acting = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const batchEpisodes = target.episodes && target.episodes.length > 0 ? target.episodes : null

  useEffect(() => {
    if (!account) return
    let live = true
    setChoice(undefined)
    setMessage('')
    const optionsRef = batchEpisodes
      ? { ...target, season: batchEpisodes[0]!.season, episode: batchEpisodes[0]!.episode }
      : target
    void onlineDownloadOptions(account, optionsRef).then((result) => {
      if (live) setChoice(result)
    }).catch((error: unknown) => {
      if (live) setMessage(error instanceof Error ? error.message : 'Could not load download options.')
    })
    return () => { live = false }
  }, [account, target.tmdbId, target.season, target.episode, batchEpisodes?.length, attempt])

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
      await queueOnlineDownload(account, { ...target, imdbId: choice.imdbId }, quality)
      onQueued()
      return
    }
    let queued = 0
    for (let i = 0; i < batchEpisodes.length; i += 1) {
      const ep = batchEpisodes[i]!
      setQueueProgress(`Queueing ${i + 1} of ${batchEpisodes.length} (S${ep.season} E${ep.episode})…`)
      const epRef = { ...target, season: ep.season, episode: ep.episode, imdbId: choice.imdbId }
      const epOptions = i === 0 ? choice : await onlineDownloadOptions(account, epRef)
      const matched = epOptions.options.find((opt) => opt.quality === quality)?.quality ?? epOptions.options[0]?.quality
      if (!matched) continue
      await queueOnlineDownload(account, { ...epRef, imdbId: epOptions.imdbId }, matched)
      queued += 1
    }
    if (!queued) throw new Error('No downloadable files were available for the selected episodes.')
    onQueued()
  })

  return (
    <View layout={{ paddingHorizontal: 8, gap: 14, paddingBottom: 8 }}>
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
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }} style={{ background: colors.elevated, cornerRadius: 16 }}>
              <FluxSpinner size={20} />
              <Text weight="medium" fontSize={13.5} color={colors.ink} layout={{ flex: 1 }}>{queueProgress}</Text>
            </View>
          ) : null}

          {!choice && !message ? (
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }} style={{ background: colors.elevated, cornerRadius: 16 }}>
              <FluxSpinner size={20} />
              <Text weight="medium" fontSize={13.5} color={colors.muted}>Loading download options…</Text>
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
          <SecondaryButton
            label="Switch Movy account"
            disabled={busy}
            onPress={() => void act(async () => {
              signOutDownloadAccount()
              setAccount(undefined)
            })}
          />
        </>
      ) : (
        <>
          <View layout={{ gap: 6, padding: 16 }} style={{ background: colors.elevated, cornerRadius: 16 }}>
            <Text weight="bold" fontSize={15.5} color={colors.ink}>Download account</Text>
            <Text weight="regular" fontSize={13} lineHeight={18} color={colors.muted}>
              Create an automatic account in one tap, or sign in with an existing Movy account.
            </Text>
          </View>
          <PrimaryButton
            label={busy ? 'Creating account…' : 'Create Movy account'}
            disabled={busy}
            onPress={() => void openAccount(true)}
          />
          <SecondaryButton label="Sign in to Movy" disabled={busy} onPress={() => void openAccount(false)} />
        </>
      )}
    </View>
  )
}
