import { FluxWebView, FluxWebViewHost } from 'app-fluxwebview'
import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import { CircleButton, PrimaryButton } from '@/components/Buttons'
import { FluxSpinner } from '@/components/PullToRefresh'
import { Text } from '@/components/Text'
import { cnoPlayerHtml, cnoWatchUrl, parseCnoProgress } from '@/cno-player'
import { getTitle } from '@/data/catalog'
import { parseOnlineId } from '@/online'
import { usePlayerLayout } from '@/player-layout'
import { useApp, usePlaybackProgress } from '@/state'
import { useColors } from '@/theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function RemotePlayerScreen({
  route,
}: {
  route: { params: { id: string; progressId?: string; season?: number; episode?: number } }
}) {
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const { preferences, isHidden, isFamilyAllowed } = useApp()
  const { progressFor, setProgress } = usePlaybackProgress()
  const { id, progressId = id, season = 1, episode = 1 } = route.params
  const title = getTitle(progressId) ?? getTitle(id)
  const blocked = title ? isHidden(progressId) || !isFamilyAllowed(title) : false
  const blockedMessage = title && isHidden(progressId)
    ? 'This title is hidden. Restore it from Settings → Hidden titles.'
    : 'Kids & Family mode restricts this title. Change the mode in Settings → Kids & family.'
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [opened, setOpened] = useState(false)
  const webview = useMemo(() => new FluxWebView(), [blocked, retry])
  const webviewRef = useRef(webview)
  webviewRef.current = webview
  const rotation = useMemo(() => ({
    setFullscreen: (landscape: boolean) => webviewRef.current.setFullscreen(landscape),
  }), [])
  const { close, ready, frame } = usePlayerLayout(rotation)
  const [identity] = useState(() => parseOnlineId(id))
  const [url] = useState(() => {
    if (!identity || blocked) return null
    const saved = progressFor(progressId)
    const sameVideo = identity.kind === 'movie' || (saved?.season === season && saved.episode === episode)
    const position = sameVideo && saved && saved.position < saved.duration * 0.95 ? saved.position : 0
    return cnoWatchUrl({
      ...identity, title: title?.name, season, episode, position,
    })
  })
  const [autoplay] = useState(preferences.onlineAutoplay)

  useEffect(() => {
    if (!url || !identity || blocked) return () => webview.releasePlayback()
    let active = true
    let observed = false
    let lastRecorded = 0
    let last: Parameters<typeof setProgress>[1] | undefined

    const stop = () => {
      if (!active) return
      active = false
      webview.releasePlayback()
      if (last) setProgress(progressId, last)
    }
    const fail = (message: string) => {
      if (!active) return
      stop()
      setError(message)
    }
    const loadError = 'CNO could not load. Check your connection and retry.'
    const onEvent = (message: string) => {
      if (!active) return
      if (message === 'load-error') {
        fail(loadError)
        return
      }
      if (message === 'frame-loaded') {
        if (!observed) {
          observed = true
          setOpened(true)
        }
        return
      }
      const progress = parseCnoProgress(message, identity)
      if (!progress) return
      if (!observed) {
        observed = true
        setOpened(true)
      }
      last = {
        position: progress.position, duration: progress.duration,
        season: progress.season, episode: progress.episode,
      }
      const now = Date.now()
      if (progress.event === 'timeupdate' && now - lastRecorded < 2000) return
      lastRecorded = now
      setProgress(progressId, last)
    }
    try {
      webview.load(cnoPlayerHtml(url, autoplay), url, onEvent)
    } catch {
      fail(loadError)
    }
    return stop
  }, [webview, url, identity, blocked, progressId, autoplay, setProgress])

  const reopen = () => {
    setError('')
    setOpened(false)
    setRetry((value) => value + 1)
  }

  const showLoading = !blocked && !error && Boolean(url) && (!ready || !opened)

  return (
    <View ref={frame} layout={{ flex: 1 }} style={{ background: '#000000' }}>
      {!blocked && !error && url ? (
        <View layout={fill} style={{ opacity: ready && opened ? 1 : 0 }} isUserInteractionEnabled={ready && opened}>
          <FluxWebViewHost key={retry} webview={webview} layout={fill} />
        </View>
      ) : null}
      {showLoading ? (
        <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 24 }} style={{ background: '#000000' }}>
          <View
            layout={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center', borderWidth: 0.75 }}
            style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 20 }}
          >
            <FluxSpinner size={30} />
          </View>
        </View>
      ) : null}
      {ready && (blocked || error || !url) ? (
        <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }} style={{ background: '#000000' }}>
          <Text weight="bold" fontSize={16} color="#FFFFFF" textAlign="center">{blocked ? blockedMessage : error || 'Online playback is unavailable for this title.'}</Text>
          {blocked ? (
            <PrimaryButton label="Back" full={false} onPress={close} />
          ) : url ? (
            <View layout={{ flexDirection: 'row', gap: 12 }}>
              <PrimaryButton label="Retry" full={false} onPress={reopen} />
              <PrimaryButton label="Back" full={false} onPress={close} />
            </View>
          ) : (
            <PrimaryButton label="Back" full={false} onPress={close} />
          )}
        </View>
      ) : null}
      {ready ? (
        <View layout={{ position: 'absolute', top: Math.max(insets.top + 8, 60), left: insets.left + 12 }}>
          <CircleButton icon={chevronLeft} onPress={close} size={48} iconSize={22} background="rgba(0,0,0,0.45)" color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  )
}
