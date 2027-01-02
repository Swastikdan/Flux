import { useQuery } from '@tanstack/react-query'
import { AnimationCurve, Image, View, type Animator, type ViewRef } from 'nitro-ui-renderer'
import type { Image as NativeImage } from 'nitro-ui-renderer/hybrids'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { artworkQuery, imageLoader, isArtworkCached, LOGO_SIZE, posterUrl } from '@/remote-image'
import { blurImage } from '@/spoiler-blur'
import { ShimmerBlock } from '@/components/Shimmer'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type ImageDecodeSize = 'view' | 'original'

/** Remote artwork: TanStack Query backed disk/memory cache with synchronized shimmer until ready. */
export function ArtworkImage({ obscured, ...props }: ArtworkProps & { obscured?: boolean }) {
  return obscured ? <ObscuredStill url={props.url} /> : <RemoteArtwork {...props} />
}

/** A few kilobytes each, so cards keep their blur while lists recycle them. */
const blurred = new Map<string, NativeImage>()
const MAX_BLURRED = 128

async function loadBlurred(url: string) {
  const image = await blurImage(await imageLoader(url).loadImage())
  blurred.set(url, image)
  if (blurred.size > MAX_BLURRED) blurred.delete(blurred.keys().next().value!)
  return image
}

// Never mount the clear image, even while the blurred one is loading or a list cell is being recycled.
function ObscuredStill({ url }: { url: string }) {
  const [result, setResult] = useState<{ url: string; image: NativeImage }>()
  const fade = useRef<ViewRef>(null)
  const loaded = result?.url === url ? result.image : undefined
  const image = loaded ?? blurred.get(url)

  useEffect(() => {
    if (blurred.get(url)) return
    let live = true
    void loadBlurred(url)
      .then((image) => {
        if (live) setResult({ url, image })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [url])

  useLayoutEffect(() => {
    const node = fade.current
    if (!node || !loaded) return
    node.opacity = 0
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    animator.startAnimation()
    return () => animator.stopAnimation(true)
  }, [loaded])

  return image ? (
    <View key={url} ref={fade} layout={fill}>
      <Image image={image} resizeMode="cover" layout={fill} />
    </View>
  ) : null
}

type ArtworkProps = {
  url: string
  recyclingKey?: string
  resizeMode?: 'cover' | 'contain'
  decodeSize?: ImageDecodeSize
  shimmer?: boolean
  fallback?: ReactNode
}

function RemoteArtwork({
  url,
  recyclingKey,
  resizeMode = 'cover',
  decodeSize = 'view',
  shimmer = true,
  fallback,
}: ArtworkProps) {
  const loader = useMemo(() => imageLoader(url), [url])
  const initiallyCached = useMemo(() => isArtworkCached(url), [url])

  const enabled = Boolean(url)
  const { status } = useQuery({
    ...artworkQuery(url),
    enabled,
  })

  const ready = enabled && (status === 'success' || initiallyCached)
  const failed = !enabled || status === 'error'
  const shouldAnimate = !initiallyCached
  const fade = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const effectiveKey = recyclingKey ? `${recyclingKey}:${url}` : url

  useLayoutEffect(() => {
    const node = fade.current
    if (!node) return
    animatorRef.current?.stopAnimation(true)
    if (!ready) {
      // Reset recycled cells so an outgoing poster never covers the incoming shimmer.
      node.opacity = 0
      return
    }
    if (!shouldAnimate) {
      node.opacity = 1
      return
    }
    node.opacity = 0
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
    return () => {
      animator.stopAnimation(true)
    }
  }, [ready, shouldAnimate, url])

  return (
    <View layout={fill}>
      {failed ? fallback : null}
      {shimmer && !ready && !failed ? <ShimmerBlock fill radius={0} /> : null}
      {!failed ? (
        <View ref={fade} layout={fill} style={{ opacity: ready && !shouldAnimate ? 1 : 0 }}>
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

// Use for individual images that must signal when decoding has finished.
// Grid images stay on the native view-sized loader.
export function useDecodedArtwork(url?: string) {
  const [result, setResult] = useState<{ url: string; image?: NativeImage }>()
  useEffect(() => {
    if (!url) return
    let live = true
    void imageLoader(url)
      .loadImage()
      .then((image) => {
        if (live) setResult({ url, image })
      })
      .catch(() => {
        if (live) setResult({ url })
      })
    return () => {
      live = false
    }
  }, [url])
  const current = result?.url === url ? result : undefined
  return { image: current?.image, failed: Boolean(current && !current.image) }
}

export function TitleLogo({
  path,
  name,
  width,
  height,
  fontSize,
  lineHeight,
  detailsPending = false,
  align = 'center',
}: {
  path?: string
  name: string
  width: `${number}%`
  height: number
  fontSize: number
  lineHeight: number
  /** Wait for title detail check before falling back to text so title logos never pop in over text. */
  detailsPending?: boolean
  align?: 'center' | 'start'
}) {
  const url = path ? posterUrl(path, LOGO_SIZE) : undefined
  const { image, failed } = useDecodedArtwork(url)
  const fade = useRef<ViewRef>(null)
  const animatorRef = useRef<Animator | null>(null)
  const startAligned = align === 'start'

  useLayoutEffect(() => {
    const node = fade.current
    if (!image || !node) return
    animatorRef.current?.stopAnimation(true)
    node.opacity = 0
    const animator = node.animate(0.18, AnimationCurve.EaseOut, () => {
      node.opacity = 1
    })
    animatorRef.current = animator
    animator.startAnimation()
    return () => {
      animator.stopAnimation(true)
    }
  }, [image])

  const waiting = detailsPending || (!image && !failed && Boolean(url))
  const aspectWidth =
    startAligned && image && image.height > 0
      ? Math.min(375, Math.max(80, Math.round((image.width / image.height) * height)))
      : undefined

  return (
    <View
      layout={{
        width,
        height,
        maxWidth: startAligned ? 375 : 520,
        alignItems: startAligned ? 'flex-start' : 'center',
        justifyContent: 'flex-end',
      }}
    >
      {image ? (
        <View
          ref={fade}
          layout={
            aspectWidth
              ? { width: aspectWidth, maxWidth: '100%', height }
              : fill
          }
          style={{ opacity: 0 }}
        >
          <Image
            image={image}
            resizeMode="contain"
            recyclingKey={url}
            layout={fill}
          />
        </View>
      ) : waiting ? (
        <View
          layout={{
            height: '100%',
            width: '100%',
            alignItems: startAligned ? 'flex-start' : 'center',
            justifyContent: 'flex-end',
          }}
        >
          <ShimmerBlock width="62%" height={Math.max(28, Math.round(height * 0.56))} radius={10} />
        </View>
      ) : (
        <Text
          weight="black"
          fontSize={fontSize}
          lineHeight={lineHeight}
          textAlign={startAligned ? 'start' : 'center'}
          numberOfLines={2}
        >
          {name}
        </Text>
      )}
    </View>
  )
}
