import { desktop } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { View } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import filmIcon from '@/assets/icons/film.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import { BottomSheet } from '@/components/BottomSheet'
import { ActionBar, PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Notice } from '@/components/Notice'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup, SettingsScroll, SettingsSectionLabel } from '@/components/Settings'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import { scannedTitleId } from '@/local-library'
import { useApp, usePlaybackProgress } from '@/state'
import type { RootStackParamList } from '@/navigation'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function StorageScreen({ embedded = false }: { embedded?: boolean }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const [watchedOnly, setWatchedOnly] = useState(false)
  const [selected, setSelected] = useState<{ root: string; uri: string; name: string }>()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const { libraryRoots, localTitles, deleteLibraryFile } = useApp()
  const { progressFor, isEpisodeWatched } = usePlaybackProgress()

  // TV folders group multiple files under one title. Use the scanner's episode
  // assignments, including manual matches, instead of parsing filenames again.
  const episodes = useMemo(() => {
    const index = new Map<string, { id: string; season: number; episode: number }>()
    for (const title of localTitles) {
      if (title.kind !== 'series') continue
      for (const season of Object.values(title.onlineEpisodes ?? {})) {
        for (const ep of season) {
          if (ep.filePath) {
            index.set(ep.filePath, { id: title.id, season: ep.season, episode: ep.episode })
          }
        }
      }
    }
    return index
  }, [localTitles])

  const remove = async () => {
    if (!selected || deleting) return
    setDeleting(true)
    setError('')
    try {
      await deleteLibraryFile(selected.root, selected.uri)
      setSelected(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the file.')
    } finally {
      setDeleting(false)
    }
  }
  const visibleFolders = useMemo(() => {
    const seen = new Set<string>()
    return libraryRoots.map((root) => {
      let bytes = 0
      const files = root.files.flatMap((file) => {
        if (seen.has(file.uri)) return []
        seen.add(file.uri)
        const ep = episodes.get(file.uri)
        const id = ep?.id ?? scannedTitleId(file.uri)
        const progress = ep ? undefined : progressFor(id)
        const watched = ep
          ? isEpisodeWatched(id, ep.season, ep.episode)
          : Boolean(progress && progress.duration > 0 && progress.position >= progress.duration * 0.95)
        if (watchedOnly && !watched) return []
        bytes += file.size || 0
        return [{ file, id, watched }]
      })
      return { ...root, files, bytes }
    }).filter((folder) => folder.files.length)
  }, [libraryRoots, episodes, progressFor, isEpisodeWatched, watchedOnly])
  const total = visibleFolders.reduce((sum, folder) => sum + folder.bytes, 0)

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {embedded ? null : <PageHeader title="Storage" onBack={() => navigation.goBack()} />}
      <SettingsScroll bottom={20} gap={14}>
        <SettingsGroup>
          <View
            layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 }}
            style={{ background: colors.surface, cornerRadius: desktop ? metrics.rowRadius : 0 }}
          >
            <View
              layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.elevated, cornerRadius: 999 }}
            >
              <Icon source={hardDriveIcon} size={22} color={colors.ink} />
            </View>
            <View layout={{ flex: 1, gap: 2 }}>
              <Text weight="bold" fontSize={24} color={colors.ink}>
                {formatSize(total)}
              </Text>
              <Text weight="regular" fontSize={13} color={colors.muted}>
                {watchedOnly ? 'Watched video storage' : 'Library video storage'}
              </Text>
            </View>
          </View>
          <View
            layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: metrics.rowInset }}
            style={{ background: colors.surface, cornerRadius: metrics.rowRadius }}
          >
            <Pressable
              layout={{ flex: 1, minHeight: desktop ? 52 : 66, justifyContent: 'center' }}
              onPress={() => setWatchedOnly((value) => !value)}
            >
              <Text weight="medium" fontSize={desktop ? 14 : 15} color={colors.ink}>Watched videos only</Text>
            </Pressable>
            <Toggle value={watchedOnly} onValueChange={setWatchedOnly} />
          </View>
        </SettingsGroup>

        {visibleFolders.map((folder) => {
          const files = folder.files
          return (
            <View key={folder.uri} layout={{ gap: 8 }}>
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: 4,
                }}
              >
                <SettingsSectionLabel>{folder.name}</SettingsSectionLabel>
                <Text weight="medium" fontSize={12} color={colors.muted}>
                  {formatSize(folder.bytes)}
                </Text>
              </View>
              <SettingsGroup>
                {files.map(({ file, id, watched }) => {
                  return (
                    <View
                      key={file.uri}
                      layout={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingHorizontal: metrics.rowInset,
                        gap: 12,
                      }}
                      style={{ background: colors.surface, cornerRadius: metrics.rowRadius }}
                    >
                      <Pressable
                        layout={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 12,
                          paddingVertical: metrics.rowPadding,
                        }}
                        onPress={() => navigation.navigate('Title', { id })}
                      >
                        <Icon source={filmIcon} size={20} color={colors.muted} />
                        <View layout={{ flex: 1, gap: 4 }}>
                          <Text weight="medium" fontSize={desktop ? 14 : 15} color={colors.ink} numberOfLines={2}>
                            {file.name}
                          </Text>
                          <Text fontSize={12} lineHeight={18} color={colors.muted}>
                            {formatSize(file.size || 0)}{watched ? ' · Watched' : ''}
                          </Text>
                        </View>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setError('')
                          setSelected({ root: folder.uri, uri: file.uri, name: file.name })
                        }}
                        haptic="light"
                        layout={{
                          minWidth: desktop ? undefined : 76,
                          minHeight: desktop ? 30 : 48,
                          paddingHorizontal: 12,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        style={{ background: colors.elevated, cornerRadius: 999 }}
                      >
                        <Text weight="bold" fontSize={13} lineHeight={18} color={colors.danger} numberOfLines={1}>
                          Delete file
                        </Text>
                      </Pressable>
                    </View>
                  )
                })}
              </SettingsGroup>
            </View>
          )
        })}
        {!visibleFolders.length ? (
          <Text fontSize={13} color={colors.muted}>
            {watchedOnly ? 'No watched videos.' : 'No videos in your library.'}
          </Text>
        ) : null}
      </SettingsScroll>
      <BottomSheet
        open={Boolean(selected)}
        title="Delete video?"
        onClose={() => {
          if (!deleting) setSelected(undefined)
        }}
      >
        <View layout={{ padding: desktop ? 8 : 20, gap: 12 }}>
          <Text fontSize={14} color={colors.ink}>
            Permanently delete {selected?.name ?? 'this video'} from your device?
          </Text>
          {error ? <Notice message={error} /> : null}
          <ActionBar>
            <PrimaryButton
              label={deleting ? 'Deleting…' : 'Delete file'}
              disabled={deleting}
              onPress={() => void remove()}
            />
            <SecondaryButton
              label="Cancel"
              disabled={deleting}
              onPress={() => setSelected(undefined)}
            />
          </ActionBar>
        </View>
      </BottomSheet>
    </View>
  )
}
