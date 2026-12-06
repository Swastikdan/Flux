import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { View } from 'nitro-ui-renderer'
import { useState } from 'react'
import bookmarkIcon from '@/assets/icons/bookmark.svg'
import checkIcon from '@/assets/icons/check.svg'
import collectionsIcon from '@/assets/icons/collections.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import infoIcon from '@/assets/icons/info.svg'
import playIcon from '@/assets/icons/play.svg'
import plusIcon from '@/assets/icons/plus.svg'
import trashIcon from '@/assets/icons/trash.svg'
import { BottomSheet } from '@/components/BottomSheet'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { Poster } from '@/components/Poster'
import { Pressable } from '@/components/Pressable'
import { Text } from '@/components/Text'
import { titleHasFile, type Title } from '@/data/catalog'
import { triggerHaptic } from '@/haptics'
import type { RootStackParamList } from '@/navigation'
import { canPlayOnline, useApp } from '@/state'
import { useColors } from '@/theme'
import {
  noMoodIcon,
  watchMoodOption,
  watchMoodOptions,
  watchStatusOption,
  watchStatusOptions,
} from '@/watchlist'

type Stack = StackNavigationProp<RootStackParamList>

export type TitleContextTarget = {
  title: Title
  continueWatching?: boolean
  onPlay?: () => void
}

function ActionRow({
  label,
  icon,
  danger = false,
  onPress,
}: {
  label: string
  icon: Parameters<typeof Icon>[0]['source']
  danger?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      layout={{
        minHeight: 50,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
      }}
      style={{ cornerRadius: 12 }}
    >
      <Icon source={icon} size={19} color={danger ? colors.danger : colors.ink} />
      <Text weight="medium" fontSize={15} color={danger ? colors.danger : colors.ink}>
        {label}
      </Text>
    </Pressable>
  )
}

export function TitleContextMenu({
  target,
  onClose,
}: {
  target: TitleContextTarget | null
  onClose: () => void
}) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const {
    preferences,
    online,
    progressFor,
    setProgress,
    watchStatusFor,
    moodFor,
    setMood,
    setWatchStatus,
    removeWatchlist,
    toggleHidden,
    customCollections,
    collectionsSynced,
    deleteLibraryFile,
  } = useApp()
  const [confirmMode, setConfirmMode] = useState<'hide' | 'delete' | 'watchlist' | 'mood' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const closeAll = () => {
    setConfirmMode(null)
    setError('')
    onClose()
  }

  if (!target) return null
  const { title, continueWatching, onPlay } = target
  const entry = progressFor(title.id)
  const isFinished = Boolean(entry && entry.duration > 0 && entry.position / entry.duration >= 0.95)
  const isStarted = Boolean(entry && entry.position > 0 && !isFinished)
  const watchStatus = watchStatusFor(title.id)
  const watchOption = watchStatus ? watchStatusOption(watchStatus) : null
  const mood = moodFor(title.id)
  const moodOption = mood ? watchMoodOption(mood) : null
  const canPlay = title.source === 'online'
    ? online && canPlayOnline(preferences)
    : title.source === 'server'
      ? online && preferences.mode !== 'local' && titleHasFile(title)
      : titleHasFile(title)
  const canDeleteFile = Boolean(title.source === 'local' && title.filePath && title.localFolder?.rootUri)

  const toggleWatched = () => {
    triggerHaptic('light')
    if (isFinished) {
      setProgress(title.id, { position: 0, duration: entry?.duration ?? Math.max(title.runtime, 1) * 60 })
    } else {
      const duration = Math.max(entry?.duration ?? 0, Math.max(title.runtime, 1) * 60)
      setProgress(title.id, {
        position: duration,
        duration,
        season: entry?.season,
        episode: entry?.episode,
      })
    }
    closeAll()
  }

  return (
    <BottomSheet
      open={Boolean(target)}
      title={
        confirmMode === 'hide'
          ? 'Remove this title?'
          : confirmMode === 'delete'
            ? 'Delete from device?'
            : confirmMode === 'watchlist'
              ? 'Watchlist status'
              : confirmMode === 'mood'
                ? 'Mood'
                : title.name
      }
      scrollable
      onClose={closeAll}
    >
      {confirmMode === 'hide' ? (
        <View layout={{ paddingHorizontal: 8, gap: 10 }}>
          <Text weight="regular" fontSize={14} lineHeight={20} color={colors.muted} layout={{ paddingHorizontal: 6 }}>
            It will be hidden from Home, Search, and Libraries. You can restore it later in Settings → Hidden titles.
          </Text>
          <ActionRow
            label="Remove this title"
            icon={eyeOffIcon}
            danger
            onPress={() => {
              triggerHaptic('medium')
              toggleHidden(title.id)
              closeAll()
            }}
          />
          <ActionRow label="Cancel" icon={infoIcon} onPress={() => setConfirmMode(null)} />
        </View>
      ) : confirmMode === 'delete' ? (
        <View layout={{ paddingHorizontal: 8, gap: 10 }}>
          <Text weight="regular" fontSize={14} lineHeight={20} color={colors.muted} layout={{ paddingHorizontal: 6 }}>
            This permanently deletes this title’s video file from your device.
          </Text>
          {error ? <Notice message={error} tone="danger" /> : null}
          <ActionRow
            label={busy ? 'Deleting…' : 'Delete permanently'}
            icon={trashIcon}
            danger
            onPress={() => {
              if (busy || !title.localFolder?.rootUri || !title.filePath) return
              setBusy(true)
              setError('')
              void deleteLibraryFile(title.localFolder.rootUri, title.filePath)
                .then(() => {
                  triggerHaptic('success')
                  closeAll()
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : 'Could not delete the file.')
                })
                .finally(() => setBusy(false))
            }}
          />
          <ActionRow label="Cancel" icon={infoIcon} onPress={() => setConfirmMode(null)} />
        </View>
      ) : confirmMode === 'watchlist' ? (
        <View layout={{ paddingHorizontal: 4, gap: 4 }}>
          {watchStatusOptions
            .filter((option) => !option.seriesOnly || title.kind === 'series')
            .map((option) => (
              <ActionRow
                key={option.value}
                label={watchStatus === option.value ? `${option.label} (Current)` : option.label}
                icon={option.icon}
                onPress={() => {
                  triggerHaptic('selection')
                  setWatchStatus(title.id, option.value)
                  closeAll()
                }}
              />
            ))}
          {watchStatus ? (
            <ActionRow
              label="Remove from Watchlist"
              icon={trashIcon}
              danger
              onPress={() => {
                triggerHaptic('light')
                removeWatchlist(title.id)
                closeAll()
              }}
            />
          ) : null}
        </View>
      ) : confirmMode === 'mood' ? (
        <View layout={{ paddingHorizontal: 4, gap: 4 }}>
          {watchMoodOptions.map((option) => (
            <ActionRow
              key={option.value}
              label={mood === option.value ? `${option.label} (Current)` : option.label}
              icon={option.icon}
              onPress={() => {
                triggerHaptic('selection')
                setMood(title.id, option.value)
                closeAll()
              }}
            />
          ))}
          <ActionRow
            label="No mood"
            icon={noMoodIcon}
            onPress={() => {
              triggerHaptic('selection')
              setMood(title.id, null)
              closeAll()
            }}
          />
        </View>
      ) : (
        <View layout={{ paddingHorizontal: 4, gap: 4 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingBottom: 8 }}>
            <Poster title={title} width={44} aspectRatio={2 / 3} radius={6} online={title.source === 'online'} />
            <View layout={{ flex: 1, gap: 2 }}>
              <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>{title.name}</Text>
              <Text weight="regular" fontSize={12} color={colors.muted}>
                {[title.year ? String(title.year) : '', title.kind === 'series' ? 'TV Show' : 'Movie'].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </View>
          {canPlay && onPlay ? (
            <ActionRow
              label={isStarted ? 'Continue watching' : title.source === 'online' ? 'Play online' : 'Play'}
              icon={playIcon}
              onPress={() => {
                closeAll()
                onPlay()
              }}
            />
          ) : null}
          <ActionRow
            label="Details"
            icon={infoIcon}
            onPress={() => {
              closeAll()
              navigation.push('Title', { id: title.id })
            }}
          />
          {continueWatching ? (
            <ActionRow
              label="Remove from Continue Watching"
              icon={eyeOffIcon}
              onPress={() => {
                triggerHaptic('light')
                setProgress(title.id, { position: 0, duration: entry?.duration ?? 0 })
                closeAll()
              }}
            />
          ) : null}
          <ActionRow
            label={isFinished ? 'Mark as unwatched' : 'Mark as finished'}
            icon={isFinished ? eyeOffIcon : checkIcon}
            onPress={toggleWatched}
          />
          <ActionRow
            label={watchOption ? `Watchlist: ${watchOption.label}` : 'Add to Watchlist'}
            icon={watchOption?.icon ?? bookmarkIcon}
            onPress={() => {
              if (!watchStatus) {
                triggerHaptic('light')
                setWatchStatus(title.id, 'watch-later')
                closeAll()
              } else {
                setConfirmMode('watchlist')
              }
            }}
          />
          {watchStatus ? (
            <ActionRow
              label={moodOption ? `Mood: ${moodOption.label}` : 'Mood: None'}
              icon={moodOption?.icon ?? noMoodIcon}
              onPress={() => setConfirmMode('mood')}
            />
          ) : null}
          {!collectionsSynced || title.tmdbId ? (
            <ActionRow
              label="Add to collection"
              icon={collectionsIcon ?? plusIcon}
              onPress={() => {
                closeAll()
                if (customCollections.length) {
                  navigation.navigate('CustomCollection', { add: title.id })
                } else {
                  navigation.navigate('CustomCollection', { create: true, add: title.id })
                }
              }}
            />
          ) : null}
          <ActionRow
            label="Remove this title"
            icon={eyeOffIcon}
            danger
            onPress={() => setConfirmMode('hide')}
          />
          {canDeleteFile ? (
            <ActionRow
              label="Delete from device"
              icon={trashIcon}
              danger
              onPress={() => setConfirmMode('delete')}
            />
          ) : null}
        </View>
      )}
    </BottomSheet>
  )
}
