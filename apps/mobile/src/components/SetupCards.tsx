import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { View } from 'nitro-ui-renderer'
import type { ImageLoader } from 'nitro-ui-renderer/hybrids'
import { useState } from 'react'
import cloudIcon from '@/assets/icons/cloud.svg'
import folderIcon from '@/assets/icons/folder.svg'
import serverIcon from '@/assets/icons/server-stack.svg'
import { ActionCard } from '@/components/ActionCard'
import { BottomSheet, SheetRow } from '@/components/BottomSheet'
import { LibraryDialog } from '@/components/LibraryDialog'
import { desktop, tv } from '@/desktop'
import { Notice } from '@/components/Notice'
import { Text } from '@/components/Text'
import type { LibraryFolderKind } from '@/local-library'
import type { RootStackParamList } from '@/navigation'
import { useApp } from '@/state'
import { useColors } from '@/theme'

type Card = { icon: ImageLoader; title: string; status: string; onPress: () => void }

/** Ways to fill the library, for first run and an empty Home on wide screens. */
export function SetupCards({ title, extra }: { title: string; extra?: Card }) {
  const colors = useColors()
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const { preferences, libraryRoots, addLibraryFolder, pebbly, serverStatus } = useApp()
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [message, setMessage] = useState('')
  const linked = Boolean(pebbly.token)
  const folders = libraryRoots.length

  const addFolder = async (kind: LibraryFolderKind) => {
    setChoosing(false)
    setBusy(true)
    setMessage('')
    try {
      await addLibraryFolder(kind)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not scan this folder.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View
      layout={{
        width: '100%',
        maxWidth: extra ? 940 : 760,
        alignSelf: 'center',
        gap: 26,
        paddingHorizontal: 32,
        paddingVertical: extra ? 72 : 0,
      }}
    >
      <Text weight="bold" fontSize={28} lineHeight={34} textAlign="center" color={colors.ink}>
        {title}
      </Text>
      <View layout={{ flexDirection: 'row', gap: 14 }}>
        {/* Few TVs have a folder picker. */}
        {tv ? null : (
          <ActionCard
            icon={folderIcon}
            title={desktop && !tv ? 'New library' : 'Media folder'}
            status={
              busy
                ? 'Adding folder…'
                : folders
                  ? `${folders} ${folders === 1 ? 'folder' : 'folders'} added`
                  : 'Play videos on this device'
            }
            done={folders > 0}
            disabled={busy}
            onPress={() => setChoosing(true)}
          />
        )}
        <ActionCard
          icon={serverIcon}
          title="Flux Server"
          status={
            !preferences.connected
              ? 'Stream from your own server'
              : serverStatus === 'error'
                ? 'Not reachable'
                : 'Connected'
          }
          done={preferences.connected && serverStatus !== 'error'}
          onPress={() => navigation.push('ServerConnect')}
        />
        <ActionCard
          icon={cloudIcon}
          title="Pebbly sync"
          status={linked ? 'Linked' : 'Sync your watchlist'}
          done={linked}
          onPress={() => navigation.push('SettingsPage', { page: 'pebbly', returnOnSync: true })}
        />
        {extra ? <ActionCard {...extra} /> : null}
      </View>
      {message ? <Notice message={message} tone="danger" /> : null}
      {desktop && !tv ? (
        choosing ? <LibraryDialog onClose={() => setChoosing(false)} /> : null
      ) : (
        <BottomSheet menu open={choosing} title="Add media folder" onClose={() => setChoosing(false)}>
          <SheetRow label="Movies" onPress={() => void addFolder('movies')} />
          <SheetRow label="TV shows" onPress={() => void addFolder('tv')} />
        </BottomSheet>
      )}
    </View>
  )
}
