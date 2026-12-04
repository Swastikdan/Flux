import { FluxWebView, FluxWebViewHost } from 'app-fluxwebview'
import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useMemo } from 'react'
import chevronLeft from '../assets/icons/chevron-left.svg'
import { CircleButton } from '../components/Buttons'
import type { RootStackParamList } from '../navigation'
import { vidyEmbedUrl } from '../vidy'

type Stack = StackNavigationProp<RootStackParamList>
const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function RemotePlayerScreen({
  route,
}: {
  route: { params: { id: string; season?: number; episode?: number } }
}) {
  const navigation = useNavigation<Stack>()
  const insets = useSafeAreaInsets()
  const season = route.params.season ?? 1
  const episode = route.params.episode ?? 1
  const webview = useMemo(() => new FluxWebView(), [])
  const url = useMemo(() => vidyEmbedUrl(route.params.id, season, episode), [route.params.id, season, episode])

  useEffect(() => {
    if (url) void webview.load(url)
    const timer = setTimeout(() => void webview.setFullscreen(true), 450)
    return () => {
      clearTimeout(timer)
      void webview.setFullscreen(false)
      webview.dispose()
    }
  }, [webview, url])

  return (
    <View layout={{ flex: 1 }} style={{ background: '#000000' }}>
      <FluxWebViewHost webview={webview} layout={fill} />
      <View
        layout={{
          position: 'absolute',
          top: insets.top + 8,
          left: insets.left + 12,
          right: insets.right + 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <CircleButton
          icon={chevronLeft}
          onPress={() => navigation.goBack()}
          size={48}
          iconSize={22}
          background="rgba(0,0,0,0.5)"
          color="#FFFFFF"
        />
      </View>
    </View>
  )
}
