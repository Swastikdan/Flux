import { AnimationCurve, Image, View, type ViewRef } from 'nitro-ui-renderer'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { artworkLoaded, imageLoader } from '../remote-image'
import { useColors } from '../theme'
import { usePulse } from './Skeleton'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

/**
 * Artwork that settles in three steps, as the web app does: a pulsing placeholder,
 * a tiny preview of the same picture, then the full image fading in once it arrives.
 * When the image fails, `fallback` shows through instead.
 */
export function ArtworkImage({
  url,
  preview,
  recyclingKey,
  resizeMode = 'cover',
  fallback,
}: {
  url: string
  /** A small rendition of the same image, shown first while the full one loads. */
  preview?: string
  recyclingKey?: string
  resizeMode?: 'cover' | 'contain'
  fallback?: ReactNode
}) {
  const colors = useColors()
  const placeholder = useRef<ViewRef>(null)
  const full = useRef<ViewRef>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const loader = useMemo(() => imageLoader(url), [url])
  const previewLoader = useMemo(() => (preview ? imageLoader(preview) : undefined), [preview])

  useEffect(() => {
    let live = true
    setStatus('loading')
    void artworkLoaded(url).then((ok) => {
      if (live) setStatus(ok ? 'ready' : 'failed')
    })
    return () => {
      live = false
    }
  }, [url])

  usePulse(placeholder, status === 'loading')

  useLayoutEffect(() => {
    const node = full.current
    const base = placeholder.current
    if (status === 'ready') {
      node?.animate(0.4, AnimationCurve.EaseOut, () => {
        if (node) node.opacity = 1
      }).startAnimation()
      base?.animate(0.4, AnimationCurve.EaseOut, () => {
        if (base) base.opacity = 0
      }).startAnimation()
      return
    }
    if (node) node.opacity = 0
    if (base) base.opacity = status === 'failed' ? 0 : base.opacity
  }, [status])

  return (
    <View layout={{ ...fill }}>
      {status === 'failed' ? fallback : null}
      <View ref={placeholder} layout={fill} style={{ background: colors.hover }} />
      {previewLoader && status !== 'failed' ? (
        <Image image={previewLoader} resizeMode={resizeMode} recyclingKey={recyclingKey} layout={fill} />
      ) : null}
      {status !== 'failed' ? (
        <View ref={full} layout={fill}>
          <Image image={loader} resizeMode={resizeMode} recyclingKey={recyclingKey} layout={fill} />
        </View>
      ) : null}
    </View>
  )
}
