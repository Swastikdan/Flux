import { AnimationCurve, Image, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import type { Image as NativeImage } from 'nitro-ui-renderer/hybrids'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { imageLoader, isArtworkCached, posterUrl, warmArtwork } from '@/remote-image'
import { ShimmerBlock } from '@/components/Shimmer'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type ImageDecodeSize = 'view' | 'original'

/** Remote artwork: view-sized lazy native decode with a shimmer until cached bytes arrive. */
export function ArtworkImage({
  url,
  recyclingKey,
  resizeMode = 'cover',
  decodeSize = 'view',
  shimmer = true,
  fallback,
}: {
  url: string
  recyclingKey?: string
  resizeMode?: 'cover' | 'contain'
  decodeSize?: ImageDecodeSize
  shimmer?: boolean
  fallback?: ReactNode
}) {
  const loader = useMemo(() => imageLoader(url), [url])
  const [trackedUrl, setTrackedUrl] = useState(url)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(() =>
    isArtworkCached(url) ? 'ready' : 'loading',
  )
  const [shouldAnimate, setShouldAnimate] = useState(false)
  if (trackedUrl !== url) {
    const cached = isArtworkCached(url)
    setTrackedUrl(url)
    setStatus(cached ? 'ready' : 'loading')
    setShouldAnimate(!cached)
  }
  const fade = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const effectiveKey = recyclingKey ? `${recyclingKey}:${url}` : url

  useEffect(() => {
    animatorRef.current?.stopAnimation(true)
    animatorRef.current = null
    if (isArtworkCached(url)) {
      setShouldAnimate(false)
      setStatus('ready')
      return
    }
    let live = true
    void warmArtwork(url)
      .then(() => {
        if (live) setStatus('ready')
      })
      .catch(() => {
        if (live) setStatus('failed')
      })
    return () => {
      live = false
    }
  }, [url])

  useLayoutEffect(() => {
    const node = fade.current
    if (!node || status !== 'ready') return
    animatorRef.current?.stopAnimation(true)
    if (!shouldAnimate) {
      node.opacity = 1
      return
    }
    node.opacity = 0
    const animator = node.animate(0.2, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
    return () => {
      animator.stopAnimation(true)
    }
  }, [status, shouldAnimate, url])

  return (
    <View layout={fill}>
      {fallback}
      {shimmer && status === 'loading' ? <ShimmerBlock fill radius={0} /> : null}
      {status !== 'failed' ? (
        <View ref={fade} layout={fill} style={{ opacity: status === 'ready' && !shouldAnimate ? 1 : 0 }}>
          <Image
            image={loader}
            decodeSize={decodeSize}
            resizeMode={resizeMode}
            recyclingKey={effectiveKey}
            layout={fill}
          />
        </View>
      ) : null}
    </View>
  )
}

export function TitleLogo({ path, name, width, height, fontSize, lineHeight }: {
  path?: string
  name: string
  width: `${number}%`
  height: number
  fontSize: number
  lineHeight: number
}) {
  const url = path ? posterUrl(path, 'w500') : undefined
  const [loaded, setLoaded] = useState<{ url: string; image: NativeImage }>()
  const [failedUrl, setFailedUrl] = useState<string>()
  const fade = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)

  useEffect(() => {
    if (!url) return
    let live = true
    void imageLoader(url).loadImage()
      .then((image) => { if (live) setLoaded({ url, image }) })
      .catch(() => { if (live) setFailedUrl(url) })
    return () => { live = false }
  }, [url])

  const image = loaded && loaded.url === url ? loaded.image : undefined

  useLayoutEffect(() => {
    const node = fade.current
    if (!image || !node) return
    animatorRef.current?.stopAnimation(true)
    node.opacity = 0
    const animator = node.animate(0.22, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
    return () => {
      animator.stopAnimation(true)
    }
  }, [image])

  const waiting = !image && failedUrl !== url && Boolean(url)

  return (
    <View layout={{ width, height, maxWidth: 520, alignItems: 'center', justifyContent: 'flex-end' }}>
      {image ? (
        <View ref={fade} layout={fill} style={{ opacity: 0 }}>
          <Image image={image} resizeMode="contain" recyclingKey={url} layout={fill} />
        </View>
      ) : waiting ? (
        <View layout={{ height: '100%', justifyContent: 'flex-end' }}>
          <ShimmerBlock width="62%" height={Math.max(28, Math.round(height * 0.62))} radius={10} />
        </View>
      ) : (
        <Text weight="black" fontSize={fontSize} lineHeight={lineHeight} textAlign="center" numberOfLines={2}>{name}</Text>
      )}
    </View>
  )
}
