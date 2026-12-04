import { ScrollView, ScrollViewContent, View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useState } from 'react'
import filmIcon from '../assets/icons/film.svg'
import folderIcon from '../assets/icons/folder.svg'
import { PrimaryButton } from '../components/Buttons'
import { Icon } from '../components/Icon'
import { Notice } from '../components/Notice'
import { PageHeader } from '../components/Screen'
import { Text } from '../components/Text'
import { demoFiles, getTitle, libraryFolders } from '../data/catalog'
import type { RootStackParamList } from '../navigation'
import { useColors } from '../theme'

type Stack = StackNavigationProp<RootStackParamList>

export function LibraryRecoveryScreen() {
  const navigation = useNavigation<Stack>()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [message, setMessage] = useState('')
  const missing = demoFiles.slice(0, 2).map((file) => ({
    ...file,
    title: getTitle(file.titleId),
  }))
  const run = () => {
    setMessage('Library locations look healthy. No files need reconnecting.')
  }
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.canvas }}>
      <PageHeader title="Reconnect media" onBack={() => navigation.goBack()} />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 12 }}>
          <Text weight="regular" fontSize={14} lineHeight={21} color={colors.muted}>
            Picker access can expire or media can move. Choose the original folder in its new location, or reconnect a missing video individually.
          </Text>
          <PrimaryButton label="Check library locations" onPress={run} />
          {message ? <Notice message={message} /> : null}

          <Text weight="bold" fontSize={15} color={colors.ink} layout={{ paddingTop: 8 }}>Library locations</Text>
          {libraryFolders.map((folder) => (
            <View
              key={folder.id}
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
              style={{ background: colors.surface, cornerRadius: 14 }}
            >
              <Icon source={folderIcon} size={20} color={colors.muted} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="medium" fontSize={14} color={colors.ink} numberOfLines={2}>{folder.name}</Text>
                <Text weight="regular" fontSize={11} color={colors.muted}>{folder.path}</Text>
              </View>
              <PrimaryButton label="Reconnect" onPress={run} full={false} />
            </View>
          ))}

          <Text weight="bold" fontSize={15} color={colors.ink} layout={{ paddingTop: 8 }}>Missing videos</Text>
          {missing.map((file) => (
            <View
              key={file.id}
              layout={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
              style={{ background: colors.surface, cornerRadius: 14 }}
            >
              <Icon source={filmIcon} size={20} color={colors.muted} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text weight="medium" fontSize={14} color={colors.ink} numberOfLines={2}>{file.name}</Text>
                <Text weight="regular" fontSize={11} color={colors.amber}>{file.title?.name ?? 'Missing video'}</Text>
              </View>
              <PrimaryButton label="Reconnect" onPress={run} full={false} />
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
