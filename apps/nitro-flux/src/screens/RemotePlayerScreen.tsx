import { FluxWebView, FluxWebViewHost } from 'app-fluxwebview'
import { View, useSafeAreaInsets } from 'nitro-ui-renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import { CircleButton, PrimaryButton } from '@/components/Buttons'
import { Text } from '@/components/Text'
import { getTitle } from '@/data/catalog'
import { parseOnlineId } from '@/online'
import { usePlayerLayout } from '@/player-layout'
import { useApp } from '@/state'
import { parseVidyBridgeMessage, vidyEmbedHtml, vidyEmbedUrl } from '@/vidy'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function RemotePlayerScreen({
  route,
}: {
  route: { params: { id: string; progressId?: string; season?: number; episode?: number } }
}) {
  const insets = useSafeAreaInsets()
  const { preferences, progressFor, setProgress, isHidden, isFamilyAllowed } = useApp()
  const { id, progressId = id, season = 1, episode = 1 } = route.params
  const title = getTitle(progressId) ?? getTitle(id)
  const blocked = title ? isHidden(progressId) || !isFamilyAllowed(title) : false
  const blockedMessage = title && isHidden(progressId)
    ? 'This title is hidden. Restore it from Settings → Hidden titles.'
    : 'Kids & Family mode restricts this title. Change the mode in Settings → Kids & family.'
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [opened, setOpened] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const webview = useMemo(() => new FluxWebView(), [blocked, retry])
  const webviewRef = useRef(webview)
  webviewRef.current = webview
  const rotation = useMemo(() => ({
    setFullscreen: (landscape: boolean) => webviewRef.current.setFullscreen(landscape),
  }), [])
  const { close, ready, frame } = usePlayerLayout(rotation)
  const lastRecorded = useRef(0)
  const last = useRef<Parameters<typeof setProgress>[1] | undefined>(undefined)
  const [identity] = useState(() => parseOnlineId(id))
  const [url] = useState(() => {
    if (!identity || blocked) return null
    const saved = progressFor(progressId)
    const sameVideo = identity.kind === 'movie' || (saved?.season === season && saved.episode === episode)
    const progress = sameVideo && saved && saved.position < saved.duration * 0.95 ? saved.position : 0
    return vidyEmbedUrl({ mediaType: identity.kind, tmdbId: identity.tmdbId, season, episode }, {
      autoplay: preferences.onlineAutoplay, episodeSelector: preferences.onlineEpisodeSelector, autoNext: preferences.autoNext, progress, color: 'FCFCFC',
    })
  })

  useEffect(() => {
    if (!url || !identity || blocked || error) return
    let active = true
    let observed = false
    const timer = setTimeout(() => { if (active) setTimedOut(true) }, 20_000)
    const onEvent = (message: string) => {
      if (!active) return
      if (message === 'load-error') {
        setError('Vidy could not load. Check your connection and retry.')
        return
      }
      const event = parseVidyBridgeMessage(message)
      if (!event || event.tmdbId !== identity.tmdbId || event.mediaType !== identity.kind) return
      if (!observed) {
        observed = true
        clearTimeout(timer)
        setOpened(true)
        setTimedOut(false)
      }
      if (event.duration <= 0) return
      last.current = {
        position: event.currentTime, duration: event.duration,
        season: identity.kind === 'tv' ? event.season ?? season : undefined,
        episode: identity.kind === 'tv' ? event.episode ?? episode : undefined,
      }
      const now = Date.now()
      if (event.event === 'timeupdate' && now - lastRecorded.current < 2000) return
      lastRecorded.current = now
      setProgress(progressId, last.current)
    }
    try {
      webview.load(vidyEmbedHtml(url), url, onEvent)
    } catch {
      clearTimeout(timer)
      setError('Vidy could not load. Check your connection and retry.')
    }
    return () => {
      active = false
      clearTimeout(timer)
      if (last.current) setProgress(progressId, last.current)
    }
  }, [webview, url, identity, blocked, error, progressId, season, episode, setProgress])

  useEffect(() => () => webview.releasePlayback(), [webview])

  useEffect(() => {
    if (error || blocked) webview.releasePlayback()
  }, [webview, error, blocked])

  const reopen = () => {
    setError('')
    setOpened(false)
    setTimedOut(false)
    setRetry((value) => value + 1)
  }

  return (
    <View ref={frame} layout={{ flex: 1 }} style={{ background: '#000000' }}>
      {!blocked && !error && url ? <FluxWebViewHost key={retry} webview={webview} layout={fill} /> : null}
      {!ready ? <View layout={fill} style={{ background: '#000000' }} /> : null}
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
      {ready && !blocked && !error && url && !opened ? (
        <View
          isUserInteractionEnabled={timedOut}
          layout={{ position: 'absolute', top: Math.max(insets.top + 8, 60), right: Math.max(insets.right + 8, 12), gap: 8, alignItems: 'flex-end' }}
        >
          <Text weight="medium" fontSize={14} color="#FFFFFF">
            {timedOut ? 'No response from the online player.' : 'Opening online player…'}
          </Text>
          {timedOut ? <PrimaryButton label="Retry" full={false} onPress={reopen} /> : null}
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
