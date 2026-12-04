import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useMemo, useState } from 'react'
import checkIcon from '../assets/icons/check.svg'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import hardDriveIcon from '../assets/icons/hard-drive.svg'
import trashIcon from '../assets/icons/trash.svg'
import { PrimaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Pressable } from '../components/Pressable'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { Toggle } from '../components/Toggle'
import { demoFiles, getTitle, libraryFolders } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function StorageScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [deleted, setDeleted] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [watchedOnly, setWatchedOnly] = useState(false)

  const files = useMemo(() => demoFiles.filter((file) => !deleted.includes(file.id)), [deleted])
  const total = libraryFolders.reduce((sum, folder) => sum + folder.bytes, 0)
  const selectedBytes = files.filter((file) => selected.includes(file.id)).reduce((sum, file) => sum + file.bytes, 0)
  const shown = useMemo(
    () => files.filter((file) => {
      const title = getTitle(file.titleId)
      if (!title) return false
      return !watchedOnly || Boolean(title)
    }),
    [files, watchedOnly],
  )

  const toggle = (id: string) => {
    setSelected((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])
  }

  const remove = () => {
    setDeleted((current) => [...current, ...selected])
    setSelected([])
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Storage" onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 20, gap: 14 }}>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 }} style={{ background: colors.surface, cornerRadius: 18 }}>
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

          {libraryFolders.filter((folder) => folder.id === 'movies' || folder.id === 'tv').map((folder) => {
            const folderFiles = shown.filter((file) => {
              const title = getTitle(file.titleId)
              if (!title) return false
              return folder.id === 'movies' ? title.kind === 'movie' : title.kind === 'series'
            })
            if (!folderFiles.length) return null
            return (
              <View key={folder.id} layout={{ gap: 8 }}>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon source={folderIcon} size={18} color={colors.muted} />
                  <Text weight="bold" fontSize={14} color={colors.ink} layout={{ flex: 1 }}>{folder.name}</Text>
                  <Text weight="medium" fontSize={12} color={colors.muted}>{formatSize(folder.bytes)}</Text>
                </View>
                {folderFiles.map((file) => {
                  const title = getTitle(file.titleId)
                  if (!title) return null
                  const active = selected.includes(file.id)
                  return (
                    <Pressable
                      key={file.id}
                      onPress={() => toggle(file.id)}
                      layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1 }}
                      style={{ background: colors.surface, borderColor: active ? colors.brand : colors.line, cornerRadius: 12 }}
                    >
                      <Icon source={filmIcon} size={18} color={colors.muted} />
                      <View layout={{ flex: 1, gap: 2 }}>
                        <Text weight="medium" fontSize={13} numberOfLines={1} color={colors.ink}>{file.name}</Text>
                        <Text weight="regular" fontSize={11} color={colors.muted}>{`${formatSize(file.bytes)} · ${title.name}`}</Text>
                      </View>
                      <View
                        layout={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}
                        style={{ background: active ? colors.brand : colors.hover, cornerRadius: 999 }}
                      >
                        {active ? <Icon source={checkIcon} size={14} color={colors.onBrand} /> : null}
                      </View>
                    </Pressable>
                  )
                })}
              </View>
            )
          })}

          {!shown.length ? (
            <Text weight="regular" fontSize={13} color={colors.muted}>No videos in your library.</Text>
          ) : null}

          {selected.length ? (
            <View layout={{ gap: 8, paddingTop: 6 }}>
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon source={trashIcon} size={16} color={colors.muted} />
                <Text weight="medium" fontSize={12} color={colors.muted}>
                  {`${selected.length} selected · ${formatSize(selectedBytes)}`}
                </Text>
              </View>
              <PrimaryButton label="Delete selected videos" onPress={remove} />
            </View>
          ) : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
