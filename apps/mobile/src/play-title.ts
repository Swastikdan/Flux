import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { useEffect, useRef } from 'react'
import { directPlayerParams } from '@/direct-video'
import { warmTitleArt } from '@/components/MediaCard'
import { episodesFor, mediaKey, titleHasFile, type Title } from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { offlineUriFor } from '@/offline-downloads'
import { previewUrl } from '@/pebbly'
import { openPreview } from '@/preview'
import { useApp, usePlaybackProgress } from '@/state'

export function usePendingVideo() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const { pendingVideoUrl, clearPendingVideoUrl } = useApp()
  useEffect(() => {
    if (!pendingVideoUrl) return
    clearPendingVideoUrl()
    navigation.push('Player', directPlayerParams(pendingVideoUrl))
  }, [pendingVideoUrl, clearPendingVideoUrl, navigation])
}

/** Plays a title from its best copy: this device, the server, then Pebbly. Opens its page if none can play. */
export function usePlayTitle() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>()
  const { online, pebbly, syncPebbly, syncServerProgress, libraryTitles, offlineDownloads } = useApp()
  const { progressFor, setProgress } = usePlaybackProgress()
  const openingPreview = useRef(false)
  const pebblyRef = useRef(pebbly)
  pebblyRef.current = pebbly
  const open = (title: Title) => {
    warmTitleArt(title)
    navigation.push('Title', { id: title.id })
  }

  return (title: Title, season?: number, episode?: number) => {
    const entry = progressFor(title.id)
    const targetSeason =
      title.kind === 'series'
        ? (season ?? entry?.season ?? title.seasons?.[0]?.number ?? 1)
        : undefined
    const targetEpisode =
      title.kind === 'series'
        ? (episode ??
          entry?.episode ??
          (targetSeason != null ? episodesFor(title, targetSeason)[0]?.episode : undefined) ??
          1)
        : undefined
    const key = mediaKey(title)
    const matches =
      title.source === 'online'
        ? libraryTitles
            .filter((item) => mediaKey(item) === key)
            .sort((a, b) => (a.source === 'local' ? -1 : b.source === 'local' ? 1 : 0))
        : [title]
    const playableMatch = matches.find(
      (candidate) =>
        Boolean(offlineUriFor(offlineDownloads, candidate, targetSeason, targetEpisode)) ||
        titleHasFile(candidate, targetSeason, targetEpisode),
    )
    if (playableMatch) {
      if (playableMatch.id !== title.id && entry && entry.position > 0 && entry.duration > 0) {
        const matchEntry = progressFor(playableMatch.id)
        const sameTarget =
          title.kind !== 'series' ||
          (matchEntry?.season === targetSeason && matchEntry?.episode === targetEpisode)
        if (!matchEntry || !sameTarget || entry.position > matchEntry.position) {
          setProgress(playableMatch.id, {
            position: entry.position,
            duration: entry.duration,
            ...(title.kind === 'series' ? { season: targetSeason, episode: targetEpisode } : {}),
          })
        }
      }
      navigation.navigate('Player', {
        id: playableMatch.id,
        season: targetSeason,
        episode: targetEpisode,
      })
      return
    }
    if (
      online &&
      pebbly.token &&
      title.tmdbId
    ) {
      if (openingPreview.current) return
      openingPreview.current = true
      const ownerToken = pebbly.token
      const ownerUrl = pebbly.url
      const sameAccount = () =>
        pebblyRef.current.token === ownerToken && pebblyRef.current.url === ownerUrl
      const tv = title.kind === 'series'
      const episodeInfo =
        tv && targetSeason != null && targetEpisode != null
          ? { season: targetSeason, episode: targetEpisode }
          : {}
      const resume = !tv || (entry?.season === targetSeason && entry?.episode === targetEpisode)
      void previewUrl(ownerUrl, ownerToken, {
        tmdbId: title.tmdbId,
        mediaType: tv ? 'tv' : 'movie',
        ...episodeInfo,
        position: resume ? (entry?.position ?? 0) : 0,
        duration: resume ? (entry?.duration ?? 0) : 0,
      })
        .then((url) => {
          if (!sameAccount()) {
            openingPreview.current = false
            return
          }
          openPreview(
            url,
            (position, duration, sync) => {
              if (!sameAccount()) return
              const next = { position, duration, ...episodeInfo }
              setProgress(title.id, next)
              if (sync) syncServerProgress(title.id, next)
            },
            (failed) => {
              openingPreview.current = false
              if (failed) open(title)
              if (sameAccount()) void syncPebbly().catch(() => {})
            },
            tv && targetSeason != null && targetEpisode != null
              ? `${title.name} · S${targetSeason} E${targetEpisode}`
              : title.name,
          )
        })
        .catch(() => {
          openingPreview.current = false
          open(title)
        })
    } else {
      open(title)
    }
  }
}
