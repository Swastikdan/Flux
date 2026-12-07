import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, View } from 'nitro-ui-renderer'
import { useCallback, useEffect, useState } from 'react'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { FluxSpinner, PullToRefresh } from '@/components/PullToRefresh'
import { PageHeader } from '@/components/Screen'
import { Text } from '@/components/Text'
import { familyAllows } from '@/family'
import { nativeLibrary } from '@/local-library'
import type { RootStackParamList } from '@/navigation'
import { queueServerDownload, type OfflineDownload } from '@/server/downloads'
import { useApp } from '@/state'
import { isForeground } from '@/storage'
import { useColors } from '@/theme'

export function DownloadsScreen() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const colors = useColors()
  const { preferences, serverSession } = useApp()
  const [items, setItems] = useState<OfflineDownload[]>()
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const [removing, setRemoving] = useState<string>()
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      let pending = true
      try {
        if (isForeground()) {
          const next = JSON.parse(await nativeLibrary().listDownloads()) as OfflineDownload[]
          pending = next.some((item) => item.status === 'queued' || item.status === 'downloading')
          if (live) setItems(next)
        }
      } catch {
        pending = false
        if (live) { setItems([]); setMessage('Could not read downloads.') }
      } finally {
        if (live && pending) timer = setTimeout(refresh, 1000)
      }
    }
    void refresh()
    return () => { live = false; clearTimeout(timer) }
  }, [revision])

  const remove = async (item: OfflineDownload) => {
    try {
      await nativeLibrary().removeDownload(item.key)
      setItems((current) => current?.filter((entry) => entry.key !== item.key))
    } catch {
      setMessage('Could not remove this download.')
    } finally {
      setRemoving(undefined)
    }
  }
  const retryFileId = (item: OfflineDownload) => {
    const [serverId, userId, fileId] = JSON.parse(item.key) as [string, number, number]
    return serverSession?.serverId === serverId && serverSession?.user.id === userId ? fileId : undefined
  }
  const retry = async (item: OfflineDownload, fileId: number) => {
    if (!serverSession) return
    setMessage('')
    try {
      await queueServerDownload(serverSession, fileId, item.name, item.certification)
      setRevision((value) => value + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not retry the download.')
    }
  }
  const visible = items?.filter((item) => familyAllows(item.certification, preferences.familyLevel, preferences.familyBlockUnrated))
  const handleRefresh = useCallback(async () => {
    try {
      const next = JSON.parse(await nativeLibrary().listDownloads()) as OfflineDownload[]
      setItems(next)
      setMessage('')
      setRevision((value) => value + 1)
    } catch {
      setMessage('Could not read downloads.')
    }
  }, [])
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Downloads" onBack={() => navigation.goBack()} />
      <PullToRefresh onRefresh={handleRefresh} indicatorTop={8}>
        <ScrollView layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ gap: 16, padding: 20 }}>
            {message ? <Text color={colors.muted}>{message}</Text> : null}
            {!items ? (
              <View layout={{ paddingVertical: 32, alignItems: 'center', gap: 12 }}>
                <FluxSpinner size={28} />
                <Text color={colors.muted}>Loading downloads…</Text>
              </View>
            ) : !visible?.length ? (
              <Text color={colors.muted}>No downloaded videos yet.</Text>
            ) : null}
            {visible?.map((item) => {
            const fileId = item.status === 'failed' ? retryFileId(item) : undefined
            return (
            <View key={item.key} layout={{ gap: 8 }}>
              <Text weight="bold" color={colors.ink}>{item.name}</Text>
              <Text color={colors.muted}>
                {item.error || (item.status === 'downloading'
                  ? item.total && item.total > 0 ? `${Math.min(99, Math.floor((item.bytes ?? 0) / item.total * 100))}%` : 'Downloading…'
                  : item.status === 'queued' ? 'Queued' : 'Available offline')}
              </Text>
              {item.uri ? <PrimaryButton label="Play offline" onPress={() => navigation.push('Player', {
                id: `offline:${item.key}`, offline: { uri: item.uri!, name: item.name },
              })} /> : null}
              {fileId ? <SecondaryButton label="Retry download" onPress={() => void retry(item, fileId)} /> : null}
              {removing === item.key ? (
                <View layout={{ flexDirection: 'row', gap: 8 }}>
                  <SecondaryButton label="Keep" onPress={() => setRemoving(undefined)} />
                  <SecondaryButton label="Confirm removal" onPress={() => void remove(item)} />
                </View>
              ) : (
                <SecondaryButton label={item.status === 'downloading' || item.status === 'queued' ? 'Cancel download' : 'Remove download'}
                  onPress={() => setRemoving(item.key)} />
              )}
            </View>
            )
            })}
          </ScrollViewContent>
        </ScrollView>
      </PullToRefresh>
    </View>
  )
}
