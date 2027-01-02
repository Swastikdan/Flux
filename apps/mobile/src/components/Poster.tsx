import { usePreferredArtwork } from '@/artwork-preferences'
import { desktop } from '@/desktop'
import { metrics } from '@/layout-metrics'
import { View, type ViewRef } from 'nitro-ui-renderer'
import type { RefObject } from 'react'
import checkIcon from '@/assets/icons/check.svg'
import filmIcon from '@/assets/icons/film.svg'
import globeIcon from '@/assets/icons/globe.svg'
import tvIcon from '@/assets/icons/tv.svg'
import { posterUrl, STILL_SIZE } from '@/remote-image'
import { gradient, rgba, useColors } from '@/theme'
import { ArtworkImage } from '@/components/ArtworkImage'
import { useApp } from '@/state'
import { watchStatusOption } from '@/watchlist'
import { Icon } from '@/components/Icon'
import { PROGRESS_CHIP_SIZE, ProgressChip } from '@/components/ProgressRing'
import { Text } from '@/components/Text'

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

export function Poster({
  title,
  path,
  obscured,
  width,
  height,
  aspectRatio,
  radius = 8,
  progress,
  recyclingKey,
  overlay,
  online = false,
  watched = false,
  showBadge,
  artRef,
}: {
  title: {
    id: string
    name: string
    posterPath: string
    backdropPath?: string
    kind?: 'movie' | 'series'
  }
  /** Override the title poster, for example with an episode still. */
  path?: string | null
  obscured?: boolean
  width?: number
  height?: number
  aspectRatio?: number
  radius?: number
  progress?: number
  recyclingKey?: string
  overlay?: boolean
  /** Hybrid sources mark online titles with a globe. */
  online?: boolean
  watched?: boolean
  showBadge?: boolean
  /** Wraps the artwork alone, so a hover can zoom it while badges and progress stay put. */
  artRef?: RefObject<ViewRef | null>
}) {
  const colors = useColors()
  const { watchStatusFor } = useApp()
  const watchStatus = watchStatusFor(title.id)
  const status = watchStatus ? watchStatusOption(watchStatus) : null
  const badgeVisible = showBadge ?? (width === undefined || width >= 80)
  const preferred = usePreferredArtwork(title.id)
  const backdrop = preferred.backdropPath ?? title.backdropPath
  const art = path ?? (preferred.posterPath || title.posterPath || backdrop)
  const size = art === backdrop ? 'w1280' : path && desktop ? STILL_SIZE : undefined
  const artwork = art ? (
    <ArtworkImage
      obscured={obscured}
      url={posterUrl(art, size)}
      recyclingKey={recyclingKey ?? title.id}
      fallback={
        <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
          <Icon
            source={title.kind === 'series' ? tvIcon : filmIcon}
            size={28}
            color={colors.muted}
          />
        </View>
      }
    />
  ) : (
    <View layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}>
      <Icon
        source={title.kind === 'series' ? tvIcon : filmIcon}
        size={28}
        color={colors.muted}
      />
    </View>
  )
  return (
    <View
      layout={{
        width: width ?? '100%',
        height,
        aspectRatio: height ? undefined : (aspectRatio ?? 2 / 3),
        overflow: 'hidden',
      }}
      style={{ background: colors.elevated, cornerRadius: radius }}
    >
      {artRef ? (
        <View ref={artRef} layout={fill}>
          {artwork}
        </View>
      ) : (
        artwork
      )}
      {overlay ? (
        <View
          layout={fill}
          style={{ background: gradient([rgba('#000000', 0), rgba('#000000', 0.55)]) }}
        />
      ) : null}
      {badgeVisible && (status || watched) ? (
        <View
          layout={{
            position: 'absolute',
            top: 6,
            right: 6,
            maxWidth: '88%',
            height: 20,
            paddingHorizontal: 7,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
          }}
          style={{ background: colors.brand, cornerRadius: 6 }}
        >
          <Icon source={status?.icon ?? checkIcon} size={11} color={colors.onBrand} />
          <Text
            weight="bold"
            fontSize={9.5}
            lineHeight={12}
            color={colors.onBrand}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {status?.label ?? 'Watched'}
          </Text>
        </View>
      ) : null}
      {badgeVisible && online ? (
        <View
          layout={{
            position: 'absolute',
            bottom: progress ? 6 + (PROGRESS_CHIP_SIZE - 20) / 2 : 6,
            right: progress ? 10 + PROGRESS_CHIP_SIZE : 6,
            maxWidth: '88%',
            height: 20,
            paddingHorizontal: 7,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            borderWidth: metrics.hairline,
          }}
          style={{
            background: colors.surface,
            borderColor: colors.line,
            cornerRadius: 6,
          }}
        >
          <Icon source={globeIcon} size={11} color={colors.ink} />
          <Text
            weight="bold"
            fontSize={9.5}
            lineHeight={12}
            color={colors.ink}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            Online
          </Text>
        </View>
      ) : null}
      {progress ? (
        <View layout={{ position: 'absolute', right: 6, bottom: 6 }}>
          <ProgressChip value={progress} />
        </View>
      ) : null}
    </View>
  )
}
