import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useCallback, useEffect, useState } from 'react'
import downloadIcon from '@/assets/icons/download.svg'
import playIcon from '@/assets/icons/play.svg'
import { PrimaryButton, SecondaryButton } from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { Notice } from '@/components/Notice'
import { FluxSpinner, PullToRefresh } from '@/components/PullToRefresh'
import { PageHeader } from '@/components/Screen'
import { SettingsGroup } from '@/components/Settings'
import { Text } from '@/components/Text'
import { familyAllows } from '@/family'
import { nativeLibrary } from '@/local-library'
import type { RootStackParamList } from '@/navigation'
import { queueServerDownload, type OfflineDownload } from '@/server/downloads'
import { useApp } from '@/state'
import { isForeground } from '@/storage'
import { alphaColor, useColors } from '@/theme'

export function DownloadsScreen() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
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
      <PageHeader title="Downloads" subtitle="Videos saved on this device for offline playback" onBack={() => navigation.goBack()} />
      <PullToRefresh onRefresh={handleRefresh} indicatorTop={8}>
        <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
          <ScrollViewContent layout={{ gap: 14, paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28 }}>
            {message ? <Notice message={message} tone="danger" /> : null}
            {!items ? (
              <View layout={{ paddingVertical: 40, alignItems: 'center', gap: 12 }}>
                <FluxSpinner size={28} />
                <Text color={colors.muted}>Loading downloads…</Text>
              </View>
            ) : !visible?.length ? (
              <EmptyState
                icon={downloadIcon}
                title="No downloaded videos yet"
                message="Use Download from any movie or series menu to save videos for offline viewing."
              />
            ) : null}
            {visible?.map((item) => {
              const fileId = item.status === 'failed' ? retryFileId(item) : undefined
              const percent = item.status === 'downloading' && item.total && item.total > 0
                ? Math.min(99, Math.floor((item.bytes ?? 0) / item.total * 100))
                : item.status === 'completed'
                  ? 100
                  : 0
              const statusText = item.error || (item.status === 'downloading'
                ? (percent > 0 ? `Downloading · ${percent}%` : 'Downloading…')
                : item.status === 'queued'
                  ? 'Queued'
                  : 'Available offline')
              return (
                <SettingsGroup key={item.key}>
                  <View
                    layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 }}
                    style={{ background: colors.surface, cornerRadius: 6 }}
                  >
                    <View
                      layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
                      style={{
                        background: item.status === 'failed' ? alphaColor(colors.danger, 0.16) : colors.elevated,
                        cornerRadius: 12,
                      }}
                    >
                      <Icon
                        source={item.uri ? playIcon : downloadIcon}
                        size={18}
                        color={item.status === 'failed' ? colors.danger : colors.ink}
                      />
                    </View>
                    <View layout={{ flex: 1, gap: 4 }}>
                      <Text weight="bold" fontSize={15} color={colors.ink} numberOfLines={2}>{item.name}</Text>
                      <Text weight="regular" fontSize={12.5} color={item.error ? colors.danger : colors.muted}>{statusText}</Text>
                      {item.status === 'downloading' ? (
                        <View layout={{ height: 4, marginTop: 4, overflow: 'hidden' }} style={{ background: colors.elevated, cornerRadius: 999 }}>
                          <View
                            layout={{ height: 4, width: `${Math.max(4, percent)}%` }}
                            style={{ background: colors.brand, cornerRadius: 999 }}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                  <View
                    layout={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}
                    style={{ background: colors.surface, cornerRadius: 6 }}
                  >
                    {item.uri ? (
                      <PrimaryButton
                        label="Play offline"
                        icon={playIcon}
                        onPress={() => navigation.push('Player', {
                          id: `offline:${item.key}`, offline: { uri: item.uri!, name: item.name },
                        })}
                      />
                    ) : null}
                    {fileId ? <PrimaryButton label="Retry download" onPress={() => void retry(item, fileId)} /> : null}
                    {removing === item.key ? (
                      <View layout={{ flexDirection: 'row', gap: 8 }}>
                        <View layout={{ flex: 1 }}>
                          <SecondaryButton label="Keep" onPress={() => setRemoving(undefined)} />
                        </View>
                        <View layout={{ flex: 1 }}>
                          <SecondaryButton label="Remove" onPress={() => void remove(item)} />
                        </View>
                      </View>
                    ) : (
                      <SecondaryButton
                        label={item.status === 'downloading' || item.status === 'queued' ? 'Cancel download' : 'Remove download'}
                        onPress={() => setRemoving(item.key)}
                      />
                    )}
                  </View>
                </SettingsGroup>
              )
            })}
          </ScrollViewContent>
        </ScrollView>
      </PullToRefresh>
    </View>
  )
}
