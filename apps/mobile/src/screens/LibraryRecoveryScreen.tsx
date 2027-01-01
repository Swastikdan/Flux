import { View } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import folderIcon from '@/assets/icons/folder.svg'
import { Button, PrimaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup, SettingsScroll, SettingsSection } from '@/components/Settings'
import { Text } from '@/components/Text'
import { desktop } from '@/desktop'
import type { LibraryRoot } from '@/local-library'
import { useApp } from '@/state'
import type { RootStackParamList } from '@/navigation'
import { useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

export function LibraryRecoveryScreen({ embedded = false }: { embedded?: boolean }) {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const [message, setMessage] = useState('')
  const { libraryRoots, refreshLibrary, addLibraryFolder } = useApp()
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState<string[]>([])
  const run = async (folder?: LibraryRoot) => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (folder) {
        if (await addLibraryFolder(folder.kind ?? 'movies', folder.uri)) {
          setUnavailable((current) => current.filter((value) => value !== folder.uri))
          setMessage(`${folder.name} reconnected.`)
        }
      } else {
        const result = await refreshLibrary()
        setUnavailable(result.unavailable)
        setMessage(
          `${result.scanned} ${result.scanned === 1 ? 'folder' : 'folders'} checked · ${result.unavailable.length} unavailable · ${result.missing} ${result.missing === 1 ? 'video' : 'videos'} missing`,
        )
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Couldn’t read this folder. Check folder access and try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      {embedded ? null : <PageHeader title="Reconnect media" onBack={() => navigation.goBack()} />}
      <SettingsScroll top={4} gap={12}>
        <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
          Reconnect a folder if its location or access has changed.
        </Text>
        {desktop ? null : (
          <PrimaryButton
            label="Check media folders"
            disabled={busy || !libraryRoots.length}
            onPress={() => run()}
          />
        )}
        {message ? <Notice message={message} /> : null}

        {libraryRoots.length ? (
          <SettingsSection
            title="Library locations"
            action={
              desktop ? (
                <Button
                  label="Check media folders"
                  size="compact"
                  variant="tonal"
                  disabled={busy}
                  onPress={() => run()}
                />
              ) : undefined
            }
          >
            <SettingsGroup>
              {libraryRoots.map((folder) => (
                <View
                  key={folder.uri}
                  layout={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                  }}
                  style={{ background: colors.surface, cornerRadius: 6 }}
                >
                  <View
                    layout={{
                      width: 38,
                      height: 38,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{ background: colors.elevated, cornerRadius: 999 }}
                  >
                    <Icon source={folderIcon} size={18} color={colors.muted} />
                  </View>
                  <View layout={{ flex: 1, gap: 2 }}>
                    <Text weight="medium" fontSize={14.5} color={colors.ink} numberOfLines={2}>
                      {folder.name}
                    </Text>
                    <Text
                      weight="regular"
                      fontSize={12}
                      color={unavailable.includes(folder.uri) ? colors.amber : colors.muted}
                    >
                      {unavailable.includes(folder.uri)
                        ? 'Unavailable'
                        : `${folder.files.length} ${folder.files.length === 1 ? 'video' : 'videos'}`}
                    </Text>
                  </View>
                  {desktop ? (
                    <Button
                      label="Reconnect folder"
                      size="compact"
                      variant="tonal"
                      onPress={() => run(folder)}
                      disabled={busy}
                    />
                  ) : (
                    <PrimaryButton
                      label="Reconnect folder"
                      onPress={() => run(folder)}
                      disabled={busy}
                      full={false}
                    />
                  )}
                </View>
              ))}
            </SettingsGroup>
          </SettingsSection>
        ) : (
          <Text fontSize={13} tone="muted">
            No library locations to reconnect.
          </Text>
        )}
      </SettingsScroll>
    </View>
  )
}
