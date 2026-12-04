import { Image, View } from 'nitro-ui-renderer'
import { useMemo, type ReactNode } from 'react'
import { imageLoader, posterUrl } from '../remote-image'
import { useColors } from '../theme'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

/** A TMDB image path painted edge to edge, with a quiet surface behind it. */
export function Artwork({
  path,
  size = 'w780',
  radius = 0,
  children,
}: {
  path: string | null | undefined
  size?: 'w342' | 'w500' | 'w780' | 'w1280' | 'original'
  radius?: number
  children?: ReactNode
}) {
  const colors = useColors()
  const loader = useMemo(
    () => (path ? imageLoader(posterUrl(path, size)) : undefined),
    [path, size],
  )
  return (
    <View
      layout={{ overflow: 'hidden', flex: 1 }}
      style={{ background: colors.surface, cornerRadius: radius }}
    >
      {loader ? (
        <Image image={loader} resizeMode="cover" layout={fill} />
      ) : null}
      {children}
    </View>
  )
}
