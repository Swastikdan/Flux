import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import filmIcon from '@/assets/icons/film.svg'
import folderIcon from '@/assets/icons/folder.svg'
import hardDriveIcon from '@/assets/icons/hard-drive.svg'
import { BottomSheet } from '@/components/BottomSheet'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { Notice } from '@/components/Notice'
import { Icon } from '@/components/Icon'
import { Pressable } from '@/components/Pressable'
import { PageHeader } from '@/components/Screen'
import { Text } from '@/components/Text'
import { Toggle } from '@/components/Toggle'
import { scannedTitleId } from '@/local-library'
import { useApp } from '@/state'
import type { RootStackParamList } from '@/navigation'
import { glass, useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function StorageScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [watchedOnly, setWatchedOnly] = useState(false)
  const [selected, setSelected] = useState<{ root: string; uri: string; name: string }>()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const { libraryRoots, progressFor, deleteLibraryFile } = useApp()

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
  const seen = new Set<string>()
  const folders = libraryRoots.map((root) => ({
    ...root,
    files: root.files.filter((file) => {
      if (seen.has(file.uri)) return false
      seen.add(file.uri)
      return true
    }),
  }))
  const total = folders.reduce((sum, folder) => sum + folder.files.reduce((bytes, file) => bytes + (file.size || 0), 0), 0)

  const visibleFolders = folders.map((folder) => ({
    ...folder,
    files: watchedOnly ? folder.files.filter((file) => {
      const progress = progressFor(scannedTitleId(file.uri))
      return Boolean(progress && progress.duration > 0 && progress.position >= progress.duration * 0.95)
    }) : folder.files,
  })).filter((folder) => folder.files.length)

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Storage" onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 20, gap: 14 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderWidth: 0.75 }} style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 18 }}>
            <Icon source={hardDriveIcon} size={26} color={colors.muted} />
            <View layout={{ flex: 1, gap: 2 }}>
              <Text weight="bold" fontSize={24} color={colors.ink}>{formatSize(total)}</Text>
              <Text weight="regular" fontSize={13} color={colors.muted}>Library video storage</Text>
            </View>
          </View>

          <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, minHeight: 42 }}>
            <Text weight="medium" fontSize={14} color={colors.ink}>Watched videos only</Text>
            <Toggle value={watchedOnly} onValueChange={setWatchedOnly} />
          </View>

          {visibleFolders.map((folder) => {
            const files = folder.files
            return (
              <View key={folder.uri} layout={{ gap: 8 }}>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon source={folderIcon} size={18} color={colors.muted} />
                  <Text weight="bold" fontSize={14} color={colors.ink} layout={{ flex: 1 }}>{folder.name}</Text>
                  <Text weight="medium" fontSize={12} color={colors.muted}>{formatSize(files.reduce((sum, file) => sum + (file.size || 0), 0))}</Text>
                </View>
                {files.map((file) => {
                  const progress = progressFor(scannedTitleId(file.uri))
                  const watched = Boolean(progress && progress.duration > 0 && progress.position >= progress.duration * 0.95)
                  return (
                    <View key={file.uri} layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Pressable onPress={() => navigation.navigate('Title', { id: scannedTitleId(file.uri) })}
                        layout={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 0.75 }}
                        style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 12 }}>
                        <Icon source={filmIcon} size={18} color={colors.muted} />
                        <View layout={{ flex: 1, gap: 2 }}>
                          <Text weight="medium" fontSize={13} numberOfLines={1} color={colors.ink}>{file.name}</Text>
                          <Text weight="regular" fontSize={11} color={colors.muted}>{`${formatSize(file.size || 0)}${watched ? ' · Watched' : ''}`}</Text>
                        </View>
                      </Pressable>
                      <SecondaryButton label="Delete" onPress={() => {
                        setError('')
                        setSelected({ root: folder.uri, uri: file.uri, name: file.name })
                      }} />
                    </View>
                  )
                })}
              </View>
            )
          })}
          {!visibleFolders.length ? (
            <Text fontSize={13} color={colors.muted}>{watchedOnly ? 'No watched videos.' : 'No videos in your library.'}</Text>
          ) : null}
        </ScrollViewContent>
      </ScrollView>
      <BottomSheet open={Boolean(selected)} title="Delete video?" onClose={() => { if (!deleting) setSelected(undefined) }}>
        <View layout={{ padding: 20, gap: 12 }}>
          <Text fontSize={14} color={colors.ink}>{selected?.name ?? "This video"} will be deleted from storage.</Text>
          {error ? <Notice message={error} /> : null}
          <PrimaryButton label={deleting ? 'Deleting…' : 'Delete file'} disabled={deleting} onPress={() => void remove()} />
          <SecondaryButton label="Cancel" disabled={deleting} onPress={() => setSelected(undefined)} />
        </View>
      </BottomSheet>
    </View>
  )
}
