import { Image, View } from 'nitro-ui-renderer'
import type { Image as NativeImage } from 'nitro-ui-renderer/hybrids'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { imageLoader, posterUrl } from '../remote-image'
import { Text } from './Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function ArtworkImage({ url, recyclingKey, resizeMode = 'cover', fallback }: {
  url: string
  recyclingKey?: string
  resizeMode?: 'cover' | 'contain'
  fallback?: ReactNode
}) {
  const loader = useMemo(() => imageLoader(url), [url])
  return (
    <View layout={fill}>
      {fallback}
      <Image image={loader} resizeMode={resizeMode} recyclingKey={recyclingKey ?? url} layout={fill} />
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
  useEffect(() => {
    if (!url) return
    let live = true
    void imageLoader(url).loadImage().then((image) => {
      if (live) setLoaded({ url, image })
    }).catch(() => {})
    return () => { live = false }
  }, [url])

  return (
    <View layout={{ width, height, maxWidth: 520, alignItems: 'center', justifyContent: 'flex-end' }}>
      {loaded && loaded.url === url ? (
        <Image image={loaded.image} resizeMode="contain" recyclingKey={url} layout={fill} />
      ) : (
        <Text weight="black" fontSize={fontSize} lineHeight={lineHeight} textAlign="center" numberOfLines={2}>{name}</Text>
      )}
    </View>
  )
}
