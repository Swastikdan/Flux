import { getDesktopClipboard } from 'nitro-ui-desktop'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { TextInput, View, type TextInputRef, type ViewRef } from 'nitro-ui-renderer'
import { useRef, useState } from 'react'
import { useDesktopInteraction } from '@/desktop'
import { Button } from '@/components/Buttons'
import { FloatingMenu, type MenuAnchor } from '@/components/FloatingMenu'
import { Text } from '@/components/Text'
import { directPlayerParams, parseDirectVideoUrl } from '@/direct-video'
import type { RootStackParamList } from '@/navigation'
import { useColors } from '@/theme'

const RETURN = 36

/** Desktop popover for playing a link. Starts with the copied link, if there is one. */
export function PlayUrlMenu({ anchor, onClose }: { anchor: MenuAnchor; onClose: () => void }) {
  const colors = useColors()
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const [copied] = useState(() => parseDirectVideoUrl(getDesktopClipboard().getText() ?? '') ?? '')
  const [url, setUrl] = useState(copied)
  const field = useRef<TextInputRef>(null)
  const form = useRef<ViewRef>(null)
  const valid = parseDirectVideoUrl(url)
  const play = () => {
    if (!valid) return
    onClose()
    navigation.navigate('Player', directPlayerParams(valid))
  }
  useDesktopInteraction(form, {
    onKeyDown: ({ code }) => {
      if (code !== RETURN) return false
      play()
      return true
    },
  })
  return (
    <FloatingMenu anchor={anchor} align="end" width={380} onClose={onClose}>
      <View ref={form} layout={{ padding: 9, gap: 10 }}>
        <Text weight="bold" fontSize={13.5} color={colors.ink}>
          Play from URL
        </Text>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            layout={{ flex: 1, height: 36, justifyContent: 'center', paddingHorizontal: 10 }}
            style={{ background: colors.elevated, cornerRadius: 12 }}
          >
            <TextInput
              ref={field}
              defaultValue={copied}
              placeholder="https://"
              onTextChanged={(change) => setUrl(change.text)}
              layout={{ height: 34 }}
            />
          </View>
          <Button label="Play" size="compact" disabled={!valid} onPress={play} />
        </View>
      </View>
    </FloatingMenu>
  )
}
