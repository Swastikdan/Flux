import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import folderIcon from '@/assets/icons/folder.svg'
import { PrimaryButton } from '@/components/Buttons'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/Screen'
import { Text } from '@/components/Text'
import type { LibraryRoot } from '@/local-library'
import { useApp } from '@/state'
import type { RootStackParamList } from '@/navigation'
import { glass, useColors } from '@/theme'

type Stack = StackNavigationProp<RootStackParamList>

export function LibraryRecoveryScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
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
          setMessage('Folder reconnected.')
        }
      } else {
        const result = await refreshLibrary()
        setUnavailable(result.unavailable)
        setMessage(`${result.scanned} folders checked · ${result.unavailable.length} unavailable · ${result.missing} videos missing`)
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not read the folder.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Reconnect media" onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
            Reconnect a folder if its location or access has changed.
          </Text>
          <PrimaryButton label="Check library locations" disabled={busy || !libraryRoots.length} onPress={() => run()} />
          {message ? <Notice message={message} /> : null}

          {libraryRoots.length ? (
            <Text weight="bold" fontSize={15} color={colors.ink} layout={{ paddingTop: 8 }}>Library locations</Text>
          ) : <Text fontSize={13} tone="muted">No library locations to reconnect.</Text>}
          {libraryRoots.map((folder) => (
            <View
              key={folder.uri}
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderWidth: 0.75 }}
              style={{ background: glass.surface, borderColor: glass.borderSoft, cornerRadius: 14 }}
            >
              <Icon source={folderIcon} size={20} color={colors.muted} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="medium" fontSize={14} color={colors.ink} numberOfLines={2}>{folder.name}</Text>
                <Text weight="regular" fontSize={11} color={unavailable.includes(folder.uri) ? colors.amber : colors.muted}>{unavailable.includes(folder.uri) ? 'Unavailable' : `${folder.files.length} videos`}</Text>
              </View>
              <PrimaryButton label="Reconnect" onPress={() => run(folder)} disabled={busy} full={false} />
            </View>
          ))}

        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
