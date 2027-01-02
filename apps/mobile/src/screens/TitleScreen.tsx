import { desktop, pageGutter, tv, useDesktopInteraction, useSecondaryClick } from '@/desktop'
import { pressAnchor } from '@/press-anchor'
import { useDesktopHeader } from '@/desktop-header'
import { toggleArtwork, usePreferredArtwork } from '@/artwork-preferences'
import { useLabEnabled, useLabs, updateLabs } from '@/labs'
import { useFollow } from '@/follows'
import {
  artworkSize,
  desktopCards,
  desktopGap,
  desktopGutter,
  galleryRatio,
  metrics,
  railPadding,
} from '@/layout-metrics'
import { desktopHeroHeight, SidebarWidth, useViewSize } from '@/responsive'
import { useQuery } from '@tanstack/react-query'
import { Platform } from 'nitro-ui-core'
import {
  AnimationCurve,
  Image,
  List,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  ListDataSource,
  useSafeAreaInsets,
  type Animator,
  type ListItem,
  type ListRenderers,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import arrowUpDownIcon from '@/assets/icons/arrow-up-down.svg'
import bookmarkIcon from '@/assets/icons/bookmark.svg'
import checkIcon from '@/assets/icons/check.svg'
import chevronDownIcon from '@/assets/icons/chevron-down.svg'
import closeIcon from '@/assets/icons/close.svg'
import collectionsIcon from '@/assets/icons/collections.svg'
import downloadIcon from '@/assets/icons/download.svg'
import eyeOffIcon from '@/assets/icons/eye-off.svg'
import filmIcon from '@/assets/icons/film.svg'
import lockIcon from '@/assets/icons/lock.svg'
import chevronLeft from '@/assets/icons/chevron-left.svg'
import chevronRight from '@/assets/icons/chevron-right.svg'
import moreIcon from '@/assets/icons/more.svg'
import pauseIcon from '@/assets/icons/pause.svg'
import playIcon from '@/assets/icons/play.svg'
import plusIcon from '@/assets/icons/plus.svg'
import searchIcon from '@/assets/icons/search.svg'
import slidersIcon from '@/assets/icons/sliders.svg'
import starIcon from '@/assets/icons/star.svg'
import trashIcon from '@/assets/icons/trash.svg'
import { BottomSheet } from '@/components/BottomSheet'
import { CenterMenuModal } from '@/components/CenterMenuModal'
import { ConfirmPrompt } from '@/components/ConfirmPrompt'
import {
  ActionBar,
  Button,
  ButtonGroup,
  BackButton,
  CircleButton,
  Chip,
  PrimaryButton,
  SecondaryButton,
} from '@/components/Buttons'
import { EmptyState } from '@/components/EmptyState'
import { FactBar } from '@/components/FactBar'
import {
  anchorOf,
  FloatingMenu,
  FloatingMenuItem,
  type MenuAnchor,
} from '@/components/FloatingMenu'
import { ArtworkImage, TitleLogo, useDecodedArtwork } from '@/components/ArtworkImage'
import { Icon } from '@/components/Icon'
import {
  GRID_GAP,
  GRID_PADDING,
  GridCard,
  useGridCardWidth,
  useHoverArtwork,
  warmTitleArt,
} from '@/components/MediaCard'
import { Notice } from '@/components/Notice'
import { Poster } from '@/components/Poster'
import { PullToRefresh } from '@/components/PullToRefresh'
import { MotionAllowed, ShimmerBlock, ShimmerVisibility } from '@/components/Shimmer'
import { SkeletonBlock } from '@/components/Skeleton'
import { ActionRow } from '@/components/ActionRow'
import { Pressable } from '@/components/Pressable'
import { SettingsGroup, SettingsRow, SettingsSectionLabel } from '@/components/Settings'
import {
  SwipeTabBar,
  TabContentTransition,
  TabSwipeArea,
  useTabSwipe,
  useTabSwipeController,
  type SwipeTabOption,
  type TabSwipeController,
} from '@/components/SwipeTabs'
import { Text } from '@/components/Text'
import { TitleContextMenu, type TitleContextTarget } from '@/components/TitleContextMenu'
import { TopFade } from '@/components/TopFade'
import {
  DesktopEpisodeRowSkeleton,
  DesktopFactsSkeleton,
  EpisodeRowSkeleton,
  TitleSkeleton,
} from '@/components/TitleSkeleton'
import {
  dateFromOffset,
  episodesFor,
  mergeHybridEpisodes,
  mergeHybridSeasons,
  getTitle,
  relatedTitles,
  mediaKey,
  registerOnlineTitle,
  registerServerTitle,
  titleHasFile,
  uniqueTitles,
  totalEpisodes,
  type SeasonInfo,
  type Title,
} from '@/data/catalog'
import type { RootStackParamList } from '@/navigation'
import { downloadPercent, offlineDownloadFor, offlineDownloadsForTitle } from '@/offline-downloads'
import {
  fetchOnlineCollection,
  fetchOnlineRecommendations,
  getMetadataPreferences,
  loadOnlineArtwork,
  loadOnlineTitle,
  loadOnlineSeason,
  loadPersonDetails,
  onlineId,
  onlineTitleQuery,
  parseOnlineId,
  type PersonDetails,
} from '@/online'
import { FluxStorage } from 'app-fluxstorage'
import { previewUrl } from '@/pebbly'
import { RESUME_ROUTE_KEY } from '@/resume-state'
import { openPreview } from '@/preview'
import { usePreviewAccess } from '@/preview-access'
import { openTrailer } from '@/trailer'
import { queryClient, queryKeys } from '@/query'
import { queueServerDownload, type OfflineDownload } from '@/server/downloads'
import { cachedServerDetail, loadServerDetail, type DetailedTitle } from '@/server/catalog'
import {
  artworkColor,
  artworkPalette,
  backdropUrl,
  detailArtwork,
  cachedArtworkColor,
  posterUrl,
  STILL_SIZE,
} from '@/remote-image'
import { useOpenSettings } from '@/settings-nav'
import { useApp, usePlaybackProgress } from '@/state'
import { triggerHaptic } from '@/haptics'
import {
  localEpisodeDeleteTargets,
  localTitleDeleteTargets,
  type LocalTitleDeleteTargets,
} from '@/local-library'
import {
  alphaColor,
  artworkFadeToCanvas,
  gradient,
  minutesLabel,
  palettes,
  rgba,
  useColors,
} from '@/theme'
import {
  noMoodIcon,
  watchMoodOption,
  watchMoodOptions,
  watchStatusOption,
  watchStatusOptions,
  type WatchMood,
  type WatchStatus,
} from '@/watchlist'

const desktopRailPadding = { left: desktopGutter, right: desktopGutter }
/** Season, sort and episode controls share one height. */
const controlHeight = desktop ? 34 : 44

const fill = { position: 'absolute' as const, top: 0, right: 0, bottom: 0, left: 0 }

type Stack = StackNavigationProp<RootStackParamList>
type DetailTab = 'episodes' | 'collection' | 'more' | 'details'

function upcomingLabel(title: Title, season: number, number: number, episode: EpisodeSummary | undefined, today: string) {
  const next = title.nextEpisode
  const date = episode?.airDate
  if (date) return date > today ? `Airs ${formatReleaseDate(date)}` : ''
  if (next && next.date > today && season > 0) {
    if (season === next.season && number === next.episode) return `Airs ${formatReleaseDate(next.date)}`
    if (season > next.season || (season === next.season && number > next.episode)) return 'Coming soon'
  }
  if (title.releaseDate && title.releaseDate > today) return 'Coming soon'
  // Undated online placeholders have neither a synopsis nor a running time.
  return episode && title.source === 'online' && !episode.runtime && !episode.overview
    ? 'Date to be announced'
    : ''
}

type EpisodeSummary = {
  airDate?: string
  id: string
  season: number
  episode: number
  name: string
  overview: string
  runtime: number
  stillPath: string
}

type TitleCellTypes = {
  header: { version: string; render: () => React.ReactNode }
  episodeGrid: { cells: TitleCellTypes['episode'][]; cardWidth: number }
  episode: {
    episode: EpisodeSummary
    availability: string
    progressValue: number
    isWatched: boolean
    selecting: boolean
    isSelected: boolean
    downloadStatus?: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed'
    downloadPercent: number
    onPauseDownload?: () => void
    onResumeDownload?: () => void
    onCancelDownload?: () => void
    onRowPress?: () => void
    onRowLongPress: () => void
  }
  episodesStatus: {
    status: 'loading' | 'retry' | 'empty'
    season: number
    columns: number
    cardWidth: number
    onRetry: () => void
  }
  collectionHeader: { name: string; count: number }
  moreRow: {
    items: Title[]
    cardWidth?: number
    onPress: (item: Title) => void
    onLongPress: (item: Title) => void
  }
  moreStatus: { loading: boolean; error: boolean; emptyLabel: string; onRetry?: () => void }
  details: { version: string; render: () => React.ReactNode }
}

const TitleSwipeContext = createContext<TabSwipeController<DetailTab> | null>(null)

function TitleSwipeRow({ children }: { children: React.ReactNode }) {
  const controller = useContext(TitleSwipeContext)
  return controller ? (
    <TabSwipeArea controller={controller}>{children}</TabSwipeArea>
  ) : (
    <>{children}</>
  )
}

const titleRenderers: ListRenderers<TitleCellTypes> = {
  header: ({ item }) => item.data.render(),
  episodeGrid: ({ item }) => (
    <View layout={{ flexDirection: 'row', gap: 18, paddingHorizontal: 32, paddingBottom: 28 }}>
      {item.data.cells.map((cell) => (
        <DesktopEpisode key={cell.episode.id} data={cell} width={item.data.cardWidth} />
      ))}
    </View>
  ),
  episode: ({ item }) => (
    <TitleSwipeRow>
      <EpisodeListRow data={item.data} />
    </TitleSwipeRow>
  ),
  episodesStatus: ({ item }) => (
    <TitleSwipeRow>
      <EpisodesStatusRow data={item.data} />
    </TitleSwipeRow>
  ),
  collectionHeader: ({ item }) => (
    <TitleSwipeRow>
      <CollectionHeaderRow data={item.data} />
    </TitleSwipeRow>
  ),
  moreRow: ({ item }) => (
    <TitleSwipeRow>
      <MoreRow data={item.data} />
    </TitleSwipeRow>
  ),
  moreStatus: ({ item }) => (
    <TitleSwipeRow>
      <MoreStatusRow data={item.data} />
    </TitleSwipeRow>
  ),
  details: ({ item }) => <TitleSwipeRow>{item.data.render()}</TitleSwipeRow>,
}

function createTitleDataSource() {
  return new ListDataSource<TitleCellTypes>({
    isContentEqualByType: {
      header: (a, b) => a.data.version === b.data.version,
      episode: (a, b) => {
        const x = a.data
        const y = b.data
        return (
          x.availability === y.availability &&
          x.episode.id === y.episode.id &&
          x.episode.name === y.episode.name &&
          x.episode.overview === y.episode.overview &&
          x.episode.stillPath === y.episode.stillPath &&
          x.episode.runtime === y.episode.runtime &&
          x.episode.season === y.episode.season &&
          x.episode.episode === y.episode.episode &&
          x.progressValue === y.progressValue &&
          x.isWatched === y.isWatched &&
          Boolean(x.onRowPress) === Boolean(y.onRowPress) &&
          x.selecting === y.selecting &&
          x.isSelected === y.isSelected &&
          Boolean(x.onPauseDownload) === Boolean(y.onPauseDownload) &&
          Boolean(x.onResumeDownload) === Boolean(y.onResumeDownload) &&
          Boolean(x.onCancelDownload) === Boolean(y.onCancelDownload) &&
          x.downloadStatus === y.downloadStatus &&
          x.downloadPercent === y.downloadPercent
        )
      },
      episodesStatus: (a, b) =>
        a.data.status === b.data.status &&
        a.data.season === b.data.season &&
        a.data.cardWidth === b.data.cardWidth,
      collectionHeader: (a, b) => a.data.name === b.data.name && a.data.count === b.data.count,
      moreRow: (a, b) =>
        a.data.cardWidth === b.data.cardWidth &&
        a.data.items.length === b.data.items.length &&
        a.data.items.every((item, index) => {
          const other = b.data.items[index]
          return (
            other != null &&
            item.id === other.id &&
            item.name === other.name &&
            item.year === other.year &&
            item.posterPath === other.posterPath &&
            item.backdropPath === other.backdropPath &&
            item.source === other.source
          )
        }),
      moreStatus: (a, b) =>
        a.data.loading === b.data.loading &&
        a.data.error === b.data.error &&
        a.data.emptyLabel === b.data.emptyLabel,
      details: (a, b) => a.data.version === b.data.version,
    },
  })
}

function DesktopEpisode({ data, width }: { data: TitleCellTypes['episode']; width: number }) {
  const colors = useColors()
  const [hovered, setHovered] = useState(false)
  const thumbRef = useRef<ViewRef>(null)
  useDesktopInteraction(thumbRef, {
    cursor: 'pointer',
    onHoverChange: (next) => setHovered(next),
  })
  const { episode, isWatched, progressValue, availability, onRowPress, onRowLongPress } = data
  const { artRef, playRef } = useHoverArtwork(hovered, hovered && !data.selecting)
  const hidden = useLabEnabled('spoilers') && !isWatched
  const fraction = isWatched ? 1 : Math.max(0, Math.min(1, progressValue))
  const badge = data.selecting
    ? data.isSelected
      ? 'Selected'
      : 'Select'
    : isWatched
      ? 'Watched'
      : fraction && episode.runtime
        ? Math.ceil(episode.runtime * (1 - fraction)) + ' min left'
        : ''
  const thumbHeight = Math.round((width * 9) / 16)
  return (
    <View ref={thumbRef} layout={{ width }}>
      <Pressable
        onPress={onRowPress ?? onRowLongPress}
        onLongPress={onRowLongPress}
        layout={{ gap: 9 }}
        pressScale={0.985}
      >
        <View
          layout={{
            width,
            height: thumbHeight,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
          }}
          style={{
            cornerRadius: 13,
            background: colors.surface,
            borderColor: 'rgba(255,255,255,0.08)',
          }}
        >
          <View
            ref={artRef}
            layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}
          >
            {episode.stillPath ? (
              <ArtworkImage
                url={posterUrl(episode.stillPath, STILL_SIZE)}
                recyclingKey={episode.id}
                obscured={hidden}
              />
            ) : (
              <Icon source={playIcon} size={28} color={colors.muted} />
            )}
          </View>
          <View
            isUserInteractionEnabled={false}
            layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}
          >
            <View
              ref={playRef}
              layout={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
              style={{
                background: 'rgba(255,255,255,0.95)',
                cornerRadius: 999,
                opacity: 0,
                boxShadow: [
                  { offsetX: 0, offsetY: 4, blurRadius: 16, spreadDistance: 0, color: 0x00000059 },
                ],
              }}
            >
              <Icon source={playIcon} size={22} color="#101012" />
            </View>
          </View>
          {badge ? (
            <View
              layout={{
                position: 'absolute',
                bottom: fraction > 0 ? 11 : 9,
                right: 9,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
              style={{ background: 'rgba(0,0,0,0.72)', cornerRadius: 7 }}
            >
              <Text color="#FFFFFF" weight="medium" fontSize={11.5}>
                {badge}
              </Text>
            </View>
          ) : null}
          {fraction > 0 ? (
            <View
              layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 }}
              style={{ background: 'rgba(255,255,255,0.34)' }}
            >
              <View
                layout={{ width: `${fraction * 100}%`, height: 4 }}
                style={{ background: '#FFFFFF', cornerRadius: 2 }}
              />
            </View>
          ) : null}
        </View>
        <Text weight="bold" fontSize={15.5} lineHeight={20} numberOfLines={2}>
          {hidden || !episode.name
            ? 'Episode ' + episode.episode
            : episode.episode + '. ' + episode.name}
        </Text>
        {!hidden && episode.overview ? (
          <Text color={colors.muted} fontSize={13.5} lineHeight={19} numberOfLines={2}>
            {episode.overview}
          </Text>
        ) : null}
        <Text color={colors.muted} fontSize={12} numberOfLines={1}>
          {[
            availability,
            episode.runtime ? episode.runtime + ' min' : '',
            episode.airDate && formatReleaseDate(episode.airDate),
                  data.downloadStatus
                    ? {
                        queued: 'Queued',
                        downloading: 'Downloading',
                        paused: 'Paused',
                        completed: 'Downloaded',
                        failed: 'Failed',
                      }[data.downloadStatus]
                    : '',
          ]
            .filter(Boolean)
            .join('  ·  ')}
        </Text>
      </Pressable>
    </View>
  )
}

function EpisodeListRow({ data }: { data: TitleCellTypes['episode'] }) {
  const colors = useColors()
  const {
    episode,
    availability,
    progressValue,
    isWatched,
    selecting,
    isSelected,
    downloadStatus,
    downloadPercent: percent,
    onPauseDownload,
    onResumeDownload,
    onCancelDownload,
    onRowPress,
    onRowLongPress,
  } = data
  const protectedEpisode = useLabEnabled('spoilers') && !isWatched
  const isActiveDownload =
    downloadStatus === 'queued' || downloadStatus === 'downloading' || downloadStatus === 'paused'
  const overlayRef = useRef<ViewRef>(null)
  const overlayAnimRef = useRef<Animator | null>(null)
  const motionAllowed = useContext(MotionAllowed)
  const screenVisible = useContext(ShimmerVisibility)
  const pulsing = downloadStatus === 'downloading' && !selecting && motionAllowed && screenVisible

  useEffect(() => {
    const node = overlayRef.current
    overlayAnimRef.current?.stopAnimation(true)
    overlayAnimRef.current = null
    if (!node || !pulsing) {
      if (node) node.opacity = 1
      return
    }
    let live = true
    let dim = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const pulse = () => {
      if (!live) return
      const anim = node.animate(0.75, AnimationCurve.EaseInOut, () => {
        node.opacity = dim ? 0.55 : 1
      })
      dim = !dim
      overlayAnimRef.current = anim
      anim.startAnimation()
      timer = setTimeout(pulse, 780)
    }
    pulse()
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      overlayAnimRef.current?.stopAnimation(true)
      overlayAnimRef.current = null
    }
  }, [pulsing])

  return (
    <View layout={{ paddingHorizontal: pageGutter, paddingBottom: 8 }}>
      <View
        layout={{
          flexDirection: 'row',
          gap: 10,
          alignItems: 'center',
          padding: 10,
          overflow: 'hidden',
          borderWidth: selecting && isSelected ? 1.5 : undefined,
        }}
        style={{
          background: selecting && isSelected ? alphaColor(colors.brand, 0.14) : colors.surface,
          borderColor: selecting && isSelected ? colors.brand : undefined,
          cornerRadius: 18,
        }}
      >
        {!selecting && isActiveDownload ? (
          <>
            <View
              ref={overlayRef}
              isUserInteractionEnabled={false}
              layout={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                width: `${Math.max(6, percent)}%`,
              }}
              style={{
                background: alphaColor(colors.brand, downloadStatus === 'paused' ? 0.06 : 0.13),
              }}
            />
            <View
              isUserInteractionEnabled={false}
              layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 }}
              style={{ background: alphaColor(colors.ink, 0.1) }}
            >
              <View
                layout={{ height: 3, width: `${Math.max(4, percent)}%` }}
                style={{ background: downloadStatus === 'paused' ? colors.muted : colors.brand }}
              />
            </View>
          </>
        ) : null}
        <Pressable
          onPress={onRowPress ?? onRowLongPress}
          onLongPress={onRowLongPress}
          longHaptic="longPress"
          layout={{ flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center' }}
          pressScale={0.985}
        >
          <View
            layout={{ width: 142, aspectRatio: 16 / 9, overflow: 'hidden' }}
            style={{ cornerRadius: 12, background: colors.elevated }}
          >
            {episode.stillPath ? (
              <ArtworkImage
                url={posterUrl(episode.stillPath, STILL_SIZE)}
                recyclingKey={episode.id}
                obscured={protectedEpisode}
              />
            ) : null}
            {!selecting && onRowPress ? (
              <View
                isUserInteractionEnabled={false}
                layout={{ ...fill, alignItems: 'center', justifyContent: 'center' }}
              >
                <View
                  layout={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                  style={{ background: '#FFFFFF', cornerRadius: 999 }}
                >
                  <Icon source={playIcon} size={24} color="#000000" />
                </View>
              </View>
            ) : null}
            {selecting ? (
              <View
                isUserInteractionEnabled={false}
                layout={{
                  position: 'absolute',
                  top: 6,
                  right: 6,
                  width: 24,
                  height: 24,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1.5,
                }}
                style={{
                  background: isSelected ? colors.brand : 'rgba(0,0,0,0.55)',
                  borderColor: isSelected ? colors.brand : 'rgba(255,255,255,0.85)',
                  cornerRadius: 999,
                }}
              >
                {isSelected ? <Icon source={checkIcon} size={14} color={colors.onBrand} /> : null}
              </View>
            ) : !availability && episode.runtime > 0 ? (
              <View
                layout={{
                  position: 'absolute',
                  top: 6,
                  right: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                }}
                style={{ background: colors.brand, cornerRadius: 5 }}
              >
                <Text weight="bold" fontSize={10} color={colors.onBrand}>{`${episode.runtime}:00`}</Text>
              </View>
            ) : null}
            {progressValue > 0 || isWatched ? (
              <View
                layout={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3 }}
                style={{ background: 'rgba(0,0,0,0.65)' }}
              >
                <View
                  layout={{ height: 3, width: `${isWatched ? 100 : progressValue * 100}%` }}
                  style={{ background: '#FFFFFF' }}
                />
              </View>
            ) : null}
          </View>
          <View layout={{ flex: 1, gap: 6 }}>
            <Text weight="bold" fontSize={14} lineHeight={18} numberOfLines={1} color={colors.ink}>
              {protectedEpisode ? `Episode ${episode.episode}` : episode.name}
            </Text>
            <Text
              weight="regular"
              fontSize={12}
              lineHeight={18}
              numberOfLines={2}
              color={colors.muted}
            >
              {availability || (protectedEpisode ? 'Description hidden' : episode.overview || 'No description available.')}
            </Text>
            <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!protectedEpisode ? (
                <Text
                  weight="medium"
                  fontSize={11}
                  color={colors.muted}
                >{`Episode ${episode.episode}`}</Text>
              ) : null}
              {!selecting && isActiveDownload ? (
                <Text
                  weight="bold"
                  fontSize={11}
                  color={downloadStatus === 'paused' ? colors.muted : colors.brand}
                >
                  {downloadStatus === 'paused'
                    ? percent > 0
                      ? `Paused · ${percent}%`
                      : 'Paused'
                    : downloadStatus === 'queued'
                      ? 'Queued'
                      : `${percent}%`}
                </Text>
              ) : !selecting && downloadStatus === 'failed' ? (
                <Text weight="bold" fontSize={11} color={colors.danger}>
                  Failed
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>
        {!selecting && isActiveDownload ? (
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Pressable
              onPress={downloadStatus === 'paused' ? onResumeDownload : onPauseDownload}
              haptic="light"
              pressScale={0.92}
              layout={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.elevated, cornerRadius: 999 }}
            >
              <Icon
                source={downloadStatus === 'paused' ? playIcon : pauseIcon}
                size={15}
                color={colors.ink}
              />
            </Pressable>
            <Pressable
              onPress={onCancelDownload}
              haptic="light"
              pressScale={0.92}
              layout={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.elevated, cornerRadius: 999 }}
            >
              <Icon source={closeIcon} size={15} color={colors.muted} />
            </Pressable>
          </View>
        ) : !selecting && downloadStatus === 'completed' ? (
          <View
            layout={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center' }}
            style={{ background: alphaColor(colors.brand, 0.16), cornerRadius: 999 }}
          >
            <Icon source={checkIcon} size={14} color={colors.brand} />
          </View>
        ) : null}
      </View>
    </View>
  )
}

function EpisodesStatusRow({ data }: { data: TitleCellTypes['episodesStatus'] }) {
  const colors = useColors()
  if (data.status === 'retry') {
    return (
      <View layout={{ paddingHorizontal: pageGutter }}>
        <PrimaryButton label="Retry loading episodes" onPress={data.onRetry} />
      </View>
    )
  }
  if (data.status === 'loading') {
    if (desktop)
      return (
        <View>
          {[0, 1].map((row) => (
            <DesktopEpisodeRowSkeleton key={row} columns={data.columns} cardWidth={data.cardWidth} />
          ))}
        </View>
      )
    return (
      <View>
        {[0, 1, 2, 3].map((index) => (
          <EpisodeRowSkeleton key={index} />
        ))}
      </View>
    )
  }
  return (
    <View layout={{ paddingHorizontal: pageGutter }}>
      <Text fontSize={13} color={colors.muted} layout={{ paddingVertical: 10 }}>
        No episodes available.
      </Text>
    </View>
  )
}

function CollectionHeaderRow({ data }: { data: TitleCellTypes['collectionHeader'] }) {
  const colors = useColors()
  return (
    <View
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: GRID_PADDING,
        paddingBottom: 12,
      }}
    >
      <Text weight="bold" fontSize={17} color={colors.ink} layout={{ flex: 1 }} numberOfLines={1}>
        {data.name}
      </Text>
      {data.count > 0 ? (
        <Text
          weight="medium"
          fontSize={12}
          color={colors.muted}
        >{`${data.count} ${data.count === 1 ? 'movie' : 'movies'}`}</Text>
      ) : null}
    </View>
  )
}

function MoreRow({ data }: { data: TitleCellTypes['moreRow'] }) {
  const defaultCardWidth = useGridCardWidth()
  const cardWidth = data.cardWidth ?? defaultCardWidth
  return (
    <View
      layout={{
        flexDirection: 'row',
        columnGap: desktop ? desktopGap : GRID_GAP,
        paddingHorizontal: pageGutter,
        paddingBottom: desktop ? desktopGap : 14,
      }}
    >
      {data.items.map((item) => (
        <GridCard
          key={item.id}
          title={item}
          width={cardWidth}
          online={item.source === 'online'}
          onPress={() => data.onPress(item)}
          onLongPress={() => data.onLongPress(item)}
        />
      ))}
    </View>
  )
}

function MoreStatusRow({ data }: { data: TitleCellTypes['moreStatus'] }) {
  const colors = useColors()
  const phoneCardWidth = useGridCardWidth()
  const desktopGrid = desktopCards(useViewSize().width, 'poster')
  const cardWidth = desktop ? desktopGrid.cardWidth : phoneCardWidth
  const gutter = pageGutter
  if (data.loading) {
    return (
      <View layout={{ flexDirection: 'row', columnGap: desktop ? desktopGap : GRID_GAP, paddingHorizontal: gutter }}>
        {Array.from({ length: desktop ? desktopGrid.columns : 3 }, (_, index) => (
          <View key={index} layout={{ width: cardWidth, gap: 6 }}>
            <SkeletonBlock aspectRatio={2 / 3} />
            <SkeletonBlock width="78%" height={12} radius={3} />
            <SkeletonBlock width="40%" height={10} radius={3} />
          </View>
        ))}
      </View>
    )
  }
  if (data.error && data.onRetry) {
    return (
      <View layout={{ paddingHorizontal: gutter, gap: 10 }}>
        <PrimaryButton label="Retry loading" onPress={data.onRetry} />
      </View>
    )
  }
  return (
    <View layout={{ paddingHorizontal: gutter }}>
      <Text fontSize={13} color={colors.muted}>
        {data.emptyLabel}
      </Text>
    </View>
  )
}

export function TitleScreen({ route }: { route: { params: { id: string } } }) {
  const navigation = useNavigation<Stack>()
  const openSettings = useOpenSettings()
  const titleId = route.params.id
  useEffect(() => {
    if (Platform.OS !== 'android') return
    FluxStorage.write(RESUME_ROUTE_KEY, JSON.stringify({ name: 'Title', params: { id: titleId } }))
  }, [titleId])
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width, height, layout } = useViewSize()
  const wideTitle = layout !== 'compact'
  const paneWidth = width - useContext(SidebarWidth)
  const columns = paneWidth >= 940 ? 4 : paneWidth >= 720 ? 3 : 2
  const { language } = getMetadataPreferences()
  const {
    preferences,
    online,
    syncPebbly,
    syncServerProgress,
    pebbly,
    matches,
    setWatchStatus,
    removeWatchlist,
    watchStatusFor,
    moodFor,
    setMood,
    isHidden,
    toggleHidden,
    isFamilyAllowed,
    customCollections,
    collectionsSynced,
    serverSession,
    libraryRoots,
    libraryTitles,
    offlineDownloads,
    refreshDownloads,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    deleteLocalFiles,
    localCatalogRevision,
    refreshLibrary,
    syncServerTitleDetail,
  } = useApp()
  const {
    progressFor,
    setProgress,
    isEpisodeWatched: isEpisodeWatchedSaved,
    setEpisodeWatched,
    setEpisodesWatched,
  } = usePlaybackProgress()
  const [title, setTitle] = useState<DetailedTitle | undefined>(
    () =>
      (serverSession && cachedServerDetail(serverSession, route.params.id)) ||
      getTitle(route.params.id),
  )
  const protect = useLabEnabled('spoilers')
  const preferred = usePreferredArtwork(title?.id)
  const {
    isPoster: hasPosterHero,
    url: artUrl,
    path: ambientPath,
  } = detailArtwork(title, wideTitle, preferred)
  const canDeleteLocal = title
    ? Boolean(localTitleDeleteTargets(title, libraryRoots)?.fileUris.length)
    : false
  const entry = title ? progressFor(title.id) : undefined
  const [tab, setTab] = useState<DetailTab>(title?.kind === 'series' ? 'episodes' : 'details')
  const [viewer, setViewer] = useState<ArtworkSelection | null>(null)
  const viewingArtwork = viewer !== null
  useLayoutEffect(() => {
    if (!viewingArtwork || Platform.OS !== 'android') return
    navigation.setOptions({ onAndroidBackPress: () => setViewer(null) })
    return () => navigation.setOptions({ onAndroidBackPress: undefined })
  }, [navigation, viewingArtwork])
  const [season, setSeason] = useState(entry?.season ?? title?.seasons?.[0]?.number ?? 1)
  const [expanded, setExpanded] = useState(false)
  const [overviewOverflows, setOverviewOverflows] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [desktopMenuAnchor, setDesktopMenuAnchor] = useState<MenuAnchor | null>(null)
  const [scrolledDown, setScrolledDown] = useState(false)
  const [watchMenu, setWatchMenu] = useState<{ anchor: MenuAnchor; align: 'start' | 'end' } | null>(
    null,
  )
  const [episodeSort, setEpisodeSort] = useState<'oldest' | 'newest'>('oldest')
  const [seasonMenu, setSeasonMenu] = useState<{
    kind: 'season' | 'sort' | 'actions'
    anchor: MenuAnchor
  } | null>(null)
  const [episodeContext, setEpisodeContext] = useState<EpisodeSummary | null>(null)
  const [localDeleteConfirm, setLocalDeleteConfirm] = useState<{
    label: string
    message: string
    targets: LocalTitleDeleteTargets
    closesTitle: boolean
  } | null>(null)
  const [localDeleting, setLocalDeleting] = useState(false)
  const [localDeleteError, setLocalDeleteError] = useState('')
  const [contextTarget, setContextTarget] = useState<TitleContextTarget | null>(null)
  const seasonTrigger = useRef<ViewRef>(null)
  const sortTrigger = useRef<ViewRef>(null)
  const actionsTrigger = useRef<ViewRef>(null)
  const watchTrigger = useRef<ViewRef>(null)
  const moreTrigger = useRef<ViewRef>(null)
  const openMoreMenu = () => {
    if (desktop) setDesktopMenuAnchor(anchorOf(moreTrigger.current))
    setMenuOpen((value) => !value)
  }
  const heroContextRef = useSecondaryClick(() => {
    setDesktopMenuAnchor(pressAnchor.current)
    setMenuOpen(true)
  })
  const heroArtRef = useRef<ViewRef>(null)
  const [selecting, setSelecting] = useState(false)
  const [selectedEpisodes, setSelectedEpisodes] = useState<string[]>([])
  const [downloadSheetOpen, setDownloadSheetOpen] = useState(false)
  const [manageDownloadsOpen, setManageDownloadsOpen] = useState(false)
  const [downloadMessage, setDownloadMessage] = useState('')
  const [queueingDownload, setQueueingDownload] = useState(false)
  const [selectedPerson, setSelectedPerson] = useState<CastMember | null>(null)
  const [personBioExpanded, setPersonBioExpanded] = useState(false)
  const wantsRecommendations = Boolean(
    title?.tmdbId && (title.source === 'online' || preferences.metadataEnabled),
  )
  const [serverDetailsLoading, setServerDetailsLoading] = useState(() =>
    Boolean(serverSession && title?.source === 'server' && !title.onlineSeasonsLoaded),
  )
  const [ambient, setAmbient] = useState<string | null>(() => {
    return ambientPath ? cachedArtworkColor(ambientPath) : null
  })
  const onlineIdentity = parseOnlineId(route.params.id)
  const isOnlineId = Boolean(onlineIdentity)
  const onlineMetadataId = isOnlineId
    ? route.params.id
    : title?.tmdbId && preferences.metadataEnabled
      ? onlineId(title.kind === 'series' ? 'tv' : 'movie', title.tmdbId)
      : null

  useEffect(() => {
    const next = getTitle(route.params.id)
    if (next?.source === 'local') setTitle({ ...next })
  }, [localCatalogRevision, route.params.id])

  const titleDetailQuery = useQuery({
    ...onlineTitleQuery(onlineMetadataId ?? ''),
    enabled: Boolean(onlineMetadataId && online),
  })

  useEffect(() => {
    const next = titleDetailQuery.data
    if (!next) return
    if (isOnlineId) {
      const known = getTitle(next.id)
      // The registry is keyed only by ID. Prefer the current locale's details on a cache hit.
      const merged = known === next ? next : registerOnlineTitle({
        ...known,
        ...next,
        onlineEpisodes: known?.onlineEpisodes ?? next.onlineEpisodes,
        onlineSeasonsLoaded: known?.onlineSeasonsLoaded ?? next.onlineSeasonsLoaded,
      })
      setTitle((prev) => {
        if (!prev) {
          setTab(merged.kind === 'series' ? 'episodes' : 'details')
          setSeason((selected) =>
            merged.seasons?.some((s) => s.number === selected)
              ? selected
              : (merged.seasons?.[0]?.number ?? selected),
          )
        }
        return { ...merged }
      })
    } else if (next.tmdbCollection !== undefined) {
      setTitle((prev) =>
        prev && prev.tmdbCollection === undefined
          ? { ...prev, tmdbCollection: next.tmdbCollection }
          : prev,
      )
    }
  }, [isOnlineId, titleDetailQuery.data])

  const titleLoading = !title && isOnlineId && online && titleDetailQuery.isPending
  useDesktopHeader(
    desktop
      ? { title: title?.name ?? '', overlay: Boolean(title) && !scrolledDown }
      : undefined,
  )
  const detailsPending = Boolean(
    title?.source === 'online' &&
      !title.onlineDetailsLoaded &&
      online &&
      titleDetailQuery.isPending,
  )

  useEffect(() => {
    const current = getTitle(route.params.id)
    if (!current || current.source !== 'server') return
    if (!serverSession) {
      setServerDetailsLoading(false)
      return
    }
    let live = true
    void loadServerDetail(serverSession, current)
      .then((next) => {
        if (!live) return
        syncServerTitleDetail(next)
        setTitle(next)
        const firstSeason = next.seasons?.[0]?.number
        if (!current.onlineSeasonsLoaded && !entry?.season && firstSeason !== undefined) {
          setSeason((selected) =>
            next.seasons?.some((s) => s.number === selected) ? selected : firstSeason,
          )
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) setServerDetailsLoading(false)
      })
    return () => {
      live = false
    }
  }, [route.params.id, serverSession])

  const relatedQuery = useQuery({
    queryKey: queryKeys.onlineRecommendations(onlineMetadataId ?? route.params.id, language),
    queryFn: () => fetchOnlineRecommendations(title!),
    enabled: Boolean(
      title && wantsRecommendations && online && (tab === 'more' || title.kind === 'movie'),
    ),
    retry: 0,
    staleTime: 10 * 60_000,
  })

  const collectionId = title?.kind === 'movie' ? title.tmdbCollection?.id : undefined
  const collectionQuery = useQuery({
    queryKey: queryKeys.onlineCollection(collectionId ?? 0, language),
    queryFn: () => fetchOnlineCollection(collectionId!),
    enabled: Boolean(collectionId && online),
    retry: 0,
    staleTime: 10 * 60_000,
  })

  const personQuery = useQuery({
    queryKey: queryKeys.personDetails(selectedPerson?.id, selectedPerson?.name ?? '', language),
    queryFn: () => loadPersonDetails({ id: selectedPerson!.id, name: selectedPerson!.name }),
    enabled: Boolean(selectedPerson && online),
    staleTime: 24 * 60 * 60_000,
  })
  const personDetails: PersonDetails | null = personQuery.data ?? null
  const personLoading = Boolean(selectedPerson && online && personQuery.isPending)

  useEffect(() => {
    if (!ambientPath) {
      setAmbient(null)
      return
    }
    const immediate = cachedArtworkColor(ambientPath)
    if (immediate) {
      setAmbient(immediate)
      return
    }
    let live = true
    // Wait briefly so the stack transition stays silky while reading uncached artwork pixels.
    const timer = setTimeout(() => {
      void artworkColor(ambientPath).then((color) => {
        if (live) setAmbient(color)
      })
    }, 60)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [ambientPath])

  useEffect(() => {
    setExpanded(false)
    setOverviewOverflows(false)
  }, [route.params.id, title?.overview])

  useEffect(() => {
    setPersonBioExpanded(false)
  }, [selectedPerson?.id, selectedPerson?.name])

  const hasCollectionTab = Boolean(title?.kind === 'movie' && title.tmdbCollection?.id)
  const detailTabs = useMemo<DetailTab[]>(
    () =>
      title?.kind === 'series'
        ? desktop ? ['episodes','more','details'] : ['episodes', 'details', 'more']
        : hasCollectionTab
          ? ['details', 'more', 'collection']
          : ['details', 'more'],
    [title?.kind, hasCollectionTab],
  )
  const detailTabOptions = useMemo<SwipeTabOption<DetailTab>[]>(
    () =>
      detailTabs.map((key) => ({
        value: key,
        label:
          key === 'episodes'
            ? 'Episodes'
            : key === 'details'
              ? 'Details'
              : key === 'collection'
                ? 'Collection'
                : desktop ? 'Related' : 'More Like This',
      })),
    [detailTabs],
  )

  useEffect(() => {
    if (title && !detailTabs.includes(tab)) {
      setTab(detailTabs[0]!)
    }
  }, [title, detailTabs, tab])

  const {
    controller: tabSwipeController,
    suppressSwipe,
    lastDirection,
  } = useTabSwipeController({
    tabs: detailTabs,
    value: tab,
    onChange: (nextTab) => {
      triggerHaptic('selection')
      setTab(nextTab)
    },
    enabled:
      Boolean(title) &&
      !viewingArtwork &&
      !selecting &&
      !menuOpen &&
      !watchMenu &&
      !seasonMenu &&
      !selectedPerson &&
      !episodeContext &&
      !contextTarget &&
      !downloadSheetOpen &&
      !manageDownloadsOpen,
  })

  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = []
    if (online) tasks.push(syncPebbly())
    if (onlineMetadataId && online) {
      tasks.push(
        loadOnlineTitle(onlineMetadataId, true).then((fresh) => {
          if (!fresh) return
          if (isOnlineId) setTitle({ ...(getTitle(fresh.id) ?? fresh) })
          else if (fresh.tmdbCollection !== undefined) {
            setTitle((prev) => (prev ? { ...prev, tmdbCollection: fresh.tmdbCollection } : prev))
          }
        }),
      )
    }
    if (title?.source === 'local') {
      tasks.push(refreshLibrary())
    }
    if (title?.source === 'server' && serverSession) {
      tasks.push(
        loadServerDetail(serverSession, title).then((next) => {
          syncServerTitleDetail(next)
          setTitle(next)
        }),
      )
    }
    if (wantsRecommendations && title && online) {
      tasks.push(
        fetchOnlineRecommendations(title, 12, true).then((items) => {
          queryClient.setQueryData(queryKeys.onlineRecommendations(onlineMetadataId ?? title.id, language), items)
        }),
      )
    }
    if (collectionId && online) {
      tasks.push(
        fetchOnlineCollection(collectionId, true).then((collectionData) => {
          queryClient.setQueryData(
            queryKeys.onlineCollection(collectionId, language),
            collectionData,
          )
        }),
      )
    }
    await Promise.allSettled(tasks)
  }, [
    collectionId,
    isOnlineId,
    language,
    online,
    syncPebbly,
    onlineMetadataId,
    refreshLibrary,
    route.params.id,
    season,
    serverSession,
    tab,
    title,
    wantsRecommendations,
  ])

  const handleOverflowsChange = useCallback((next: boolean) => {
    setOverviewOverflows(next)
  }, [])

  const palette = useMemo(() => artworkPalette(ambient, colors), [ambient, colors])
  const pageTint = palette.backdrop
  const heroFade = useMemo(
    () => artworkFadeToCanvas(pageTint, colors.backdrop, hasPosterHero ? 0.34 : 0.3, 0.94),
    [pageTint, colors.backdrop, hasPosterHero],
  )
  const recommendationsLoading = Boolean(
    tab === 'more' && online && wantsRecommendations && relatedQuery.isPending,
  )
  const recommendationsError = Boolean(
    tab === 'more' &&
      online &&
      wantsRecommendations &&
      !relatedQuery.isPending &&
      relatedQuery.isError,
  )
  const onlineRelated = relatedQuery.data
  const related = useMemo(() => {
    if (!title || tab !== 'more' || recommendationsLoading) return []
    const visible = (item: Title) => !isHidden(item.id) && isFamilyAllowed(item)
    const available = libraryTitles.filter(visible)
    const byKey = new Map(available.map((item) => [mediaKey(item), item]))
    return uniqueTitles([
      ...(onlineRelated ?? []).map((item) => byKey.get(mediaKey(item)) ?? item).filter(visible),
      ...relatedTitles(title, available),
    ]).slice(0, 12)
  }, [title, tab, recommendationsLoading, onlineRelated, libraryTitles, isHidden, isFamilyAllowed])

  const collectionLoading = Boolean(
    tab === 'collection' && online && collectionId && collectionQuery.isPending,
  )
  const collectionError = Boolean(
    tab === 'collection' &&
      online &&
      collectionId &&
      !collectionQuery.isPending &&
      collectionQuery.isError,
  )
  const collectionParts = useMemo(() => {
    if (!title || tab !== 'collection' || !collectionId) return []
    const visible = (item: Title) => !isHidden(item.id) && isFamilyAllowed(item)
    const available = libraryTitles.filter(visible)
    const byKey = new Map(available.map((item) => [mediaKey(item), item]))
    const remoteParts = (collectionQuery.data?.parts ?? [])
      .map((item) => byKey.get(mediaKey(item)) ?? item)
      .filter(visible)
    if (remoteParts.length) return remoteParts
    if (collectionLoading) return []
    return available
      .filter((item) => item.tmdbCollection?.id === collectionId)
      .sort((a, b) => (a.year || 9999) - (b.year || 9999))
  }, [
    title,
    tab,
    collectionId,
    collectionQuery.data,
    collectionLoading,
    libraryTitles,
    isHidden,
    isFamilyAllowed,
  ])

  const isEpisodeWatched = useCallback(
    (seasonNumber: number, episodeNumber: number) =>
      Boolean(title && isEpisodeWatchedSaved(title.id, seasonNumber, episodeNumber)),
    [title, isEpisodeWatchedSaved],
  )

  const seasonId = isOnlineId || title?.source === 'local' ? onlineMetadataId : null
  const seasonQuery = useQuery({
    queryKey: queryKeys.onlineSeason(seasonId ?? route.params.id, season, language),
    queryFn: () => loadOnlineSeason({ id: seasonId! }, season),
    enabled:
      online &&
      preferences.metadataEnabled &&
      Boolean(seasonId) &&
      title?.kind === 'series' &&
      tab === 'episodes',
    staleTime: 10 * 60_000,
    retry: false,
  })
  const episodes = useMemo(() => {
    if (!title || title.kind !== 'series') return []
    const local = episodesFor(title, season)
    if (!seasonId || !seasonQuery.data?.length) return local
    return isOnlineId ? seasonQuery.data : mergeHybridEpisodes(local, seasonQuery.data)
  }, [title, season, seasonId, isOnlineId, seasonQuery.data])

  const visibleEpisodes = useMemo(
    () => (episodeSort === 'newest' ? [...episodes].reverse() : episodes),
    [episodes, episodeSort],
  )
  const seasonWatched =
    episodes.length > 0 &&
    episodes.every((episode) => isEpisodeWatched(episode.season, episode.episode))
  const seasonOptions = useMemo(() => {
    if (title?.source !== 'local' || !seasonId) return title?.seasons ?? []
    const saved = matches[title.id]
    const catalog =
      titleDetailQuery.data?.seasons ??
      (saved?.tmdbId === title.tmdbId ? saved?.seasons : undefined)
    return mergeHybridSeasons(title.seasons, catalog)
  }, [title, seasonId, matches, titleDetailQuery.data])
  const activeSeason = seasonOptions.find((item) => item.number === season) ?? seasonOptions[0]
  const openSeasonMenu = (kind: 'season' | 'sort' | 'actions', node: ViewRef | null) => {
    const anchor = anchorOf(node)
    if (anchor) setSeasonMenu({ kind, anchor })
  }
  const openWatchMenu = (node: ViewRef | null, align: 'start' | 'end' = 'start') => {
    if (!title) return
    if (!watchStatus) {
      triggerHaptic('light')
      setWatchStatus(title.id, 'watch-later')
      return
    }
    triggerHaptic('light')
    const anchor = anchorOf(node)
    if (anchor) setWatchMenu({ anchor, align })
  }
  const toggleSeasonWatched = () => {
    if (!title) return
    triggerHaptic('light')
    setEpisodesWatched(title.id, episodes, !seasonWatched)
    setSeasonMenu(null)
  }
  const collection = title
    ? customCollections.find((item) => item.titleIds.includes(title.id))
    : undefined
  const watchStatus = title ? watchStatusFor(title.id) : null
  const watchMood = title ? moodFor(title.id) : null
  const titleDownloads = useMemo(
    () => offlineDownloadsForTitle(offlineDownloads, title),
    [offlineDownloads, title],
  )
  const movieDownload = useMemo(
    () => (title?.kind === 'movie' ? offlineDownloadFor(offlineDownloads, title) : undefined),
    [offlineDownloads, title],
  )
  const titleDownloadSignature = useMemo(
    () =>
      titleDownloads.map((item) => `${item.key}:${item.status}:${downloadPercent(item)}`).join(','),
    [titleDownloads],
  )
  const titleMetadata = titleDetailQuery.data
  const trailer = titleMetadata?.trailer ?? title?.trailer
  const artworkQuery = useQuery({
    queryKey: queryKeys.onlineArtwork(onlineMetadataId ?? route.params.id),
    queryFn: () => loadOnlineArtwork(onlineMetadataId!),
    enabled: Boolean(onlineMetadataId && online && tab === 'details'),
    retry: 0,
    staleTime: 24 * 60 * 60_000,
  })
  const posters = useMemo(
    () =>
      uniquePaths([
        title?.posterPath,
        titleMetadata?.posterPath,
        ...(artworkQuery.data?.posters ?? []),
      ]),
    [title?.posterPath, titleMetadata?.posterPath, artworkQuery.data],
  )
  const backdrops = useMemo(
    () =>
      uniquePaths([
        title?.backdropPath,
        titleMetadata?.backdropPath,
        ...(titleMetadata?.backdropGallery ?? title?.backdropGallery ?? []),
        ...(artworkQuery.data?.backdrops ?? []),
      ]),
    [
      title?.backdropPath,
      titleMetadata?.backdropPath,
      titleMetadata?.backdropGallery,
      title?.backdropGallery,
      artworkQuery.data,
    ],
  )
  const crew = titleMetadata?.directors ?? title?.directors
  const directors = crew?.length
    ? crew
    : (title?.director || titleMetadata?.director || '')
        .split(', ')
        .filter(Boolean)
        .map((name) => ({ name, id: undefined }))
  const cast = title?.castArtwork ?? titleMetadata?.castArtwork ?? []
  const blockedReason = title
    ? !isFamilyAllowed(title)
      ? 'family'
      : isHidden(title.id)
        ? 'hidden'
        : null
    : null
  const blockedMessage = blockedReason
    ? blockedReason === 'family'
      ? title?.certification
        ? `Restricted · ${title.certification}`
        : 'Restricted'
      : 'Hidden title'
    : null
  const [titleSource] = useState(createTitleDataSource)
  const headerRenderRef = useRef<() => React.ReactNode>(() => null)
  const detailsRenderRef = useRef<() => React.ReactNode>(() => null)
  const episodeActionsRef = useRef({
    playEpisode: (_s: number, _e: number) => {},
    openEpisodeContext: (_ep: EpisodeSummary) => {},
    pauseDownloadItem: (_key: string) => {},
    resumeDownloadItem: (_item: OfflineDownload) => {},
    cancelDownloadItem: (_key: string) => {},
    toggleSelected: (_id: string) => {},
    retrySeason: () => {},
    retryRelated: () => {},
    retryCollection: () => {},
    pushTitle: (_id: string) => {},
    openMoreContext: (_item: Title) => {},
  })

  const localPlaybackTitle: DetailedTitle | undefined = title
    ? title.source === 'online'
      ? libraryTitles.find((item) => item.source === 'local' && mediaKey(item) === mediaKey(title))
      : title
    : undefined
  const movieParts =
    desktop && Platform.OS !== 'android' && localPlaybackTitle?.kind === 'movie'
      ? localPlaybackTitle.serverParts ?? localPlaybackTitle.parts
      : undefined
  const headerVersion = title
    ? [
        wideTitle,
        movieParts
          ?.map((part) => `${part.number}:${'fileId' in part ? part.fileId : part.filePath}`)
          .join(','),
        desktop
          ? [paneWidth, height, entry?.season, entry?.episode, entry?.position, blockedMessage, trailer, title.filePath].join(':')
          : '',
        artUrl,
        title.id,
        title.name,
        title.backdropPath ?? '',
        title.posterPath,
        title.logoPath ?? '',
        title.overview,
        title.rating,
        title.year,
        title.certification,
        title.runtime,
        title.genres.join(','),
        title.tmdbCollection?.id ?? '',
        title.tmdbCollection?.name ?? '',
        detailsPending ? '1' : '0',
        pageTint,
        expanded ? '1' : '0',
        overviewOverflows ? '1' : '0',
        watchStatus ?? '',
        watchMood ?? '',
        tab,
        season,
        seasonOptions.length,
        episodes.length,
        activeSeason?.episodes ?? '',
        selecting ? '1' : '0',
        episodeSort,
        downloadMessage,
        titleDownloadSignature,
        insets.top,
      ].join('|')
    : ''

  const detailsError = Boolean(
    title?.source === 'online' &&
      !title.onlineDetailsLoaded &&
      online &&
      !detailsPending &&
      titleDetailQuery.isError,
  )
  const detailsVersion = title
    ? [
        title.id,
        detailsPending ? '1' : '0',
        detailsError ? '1' : '0',
        title.tagline ?? '',
        posters.join(','),
        backdrops.join(','),
        directors.map((person) => person.id ?? person.name).join(','),
        title.director,
        title.releaseDate ?? '',
        title.year,
        title.certification,
        title.genres.join(','),
        title.runtime,
        title.rating,
        title.country,
        seasonOptions.length,
        totalEpisodes({ ...title, seasons: seasonOptions }),
        cast.map((p) => `${p.name}:${p.character}:${p.profile ?? ''}`).join(','),
        collection?.id ?? '',
        collection?.name ?? '',
        collection?.titleIds.length ?? 0,
      ].join('|')
    : ''

  const fileAllowed = Boolean(localPlaybackTitle)
  const openingPreview = useRef(false)
  const previewOwner = useRef(pebbly)
  previewOwner.current = pebbly
  const previewEligible = Boolean(
    online && !blockedMessage && title?.tmdbId && pebbly.token &&
    (title.kind === 'series' || !localPlaybackTitle || !titleHasFile(localPlaybackTitle)),
  )
  const previewAccess = usePreviewAccess(previewEligible)
  const previewAllowed = previewEligible && previewAccess.allowed
  const today = dateFromOffset(0)
  const listItems = useMemo<ListItem<TitleCellTypes>[]>(() => {
    if (!title) return []
    const rows: ListItem<TitleCellTypes>[] = [
      {
        key: 'header',
        type: 'header',
        data: { version: headerVersion, render: () => headerRenderRef.current() },
      },
    ]
    if (tab === 'episodes' && title.kind === 'series') {
      const cardWidth = Math.floor((paneWidth - 64 - 18 * (columns - 1)) / columns)
      let cells: TitleCellTypes['episode'][] = []
      const seenEpisodes = new Set<string>()
      for (const episode of visibleEpisodes) {
        if (seenEpisodes.has(episode.id)) continue
        seenEpisodes.add(episode.id)
        const current = entry?.season === episode.season && entry?.episode === episode.episode
        const progressValue =
          current && entry && entry.duration > 0 ? entry.position / entry.duration : 0
        const isWatched = isEpisodeWatched(episode.season, episode.episode)
        const isSelected = selectedEpisodes.includes(episode.id)
        const epDownload = offlineDownloadFor(
          offlineDownloads,
          title,
          episode.season,
          episode.episode,
        )
        const epHasOffline = epDownload?.status === 'completed' && Boolean(epDownload.uri)
        const hasFile = epHasOffline || (fileAllowed && localPlaybackTitle &&
          titleHasFile(localPlaybackTitle, episode.season, episode.episode))
        const availability = hasFile ? '' : upcomingLabel(title, episode.season, episode.episode, episode, today)
        const cell: TitleCellTypes['episode'] = {
            episode,
            availability,
            progressValue,
            isWatched,
            selecting,
            isSelected,
            downloadStatus: epDownload?.status,
            downloadPercent: downloadPercent(epDownload),
            onPauseDownload:
              epDownload && (epDownload.status === 'downloading' || epDownload.status === 'queued')
                ? () => episodeActionsRef.current.pauseDownloadItem(epDownload.key)
                : undefined,
            onResumeDownload:
              epDownload && epDownload.status === 'paused'
                ? () => episodeActionsRef.current.resumeDownloadItem(epDownload)
                : undefined,
            onCancelDownload:
              epDownload &&
              (epDownload.status === 'downloading' ||
                epDownload.status === 'queued' ||
                epDownload.status === 'paused')
                ? () => episodeActionsRef.current.cancelDownloadItem(epDownload.key)
                : undefined,
            onRowPress:
              selecting ||
              (!blockedMessage && !availability && (previewAllowed || hasFile))
                ? () => {
                    if (selecting) episodeActionsRef.current.toggleSelected(episode.id)
                    else episodeActionsRef.current.playEpisode(episode.season, episode.episode)
                  }
                : undefined,
            onRowLongPress: () => {
              if (selecting) episodeActionsRef.current.toggleSelected(episode.id)
              else episodeActionsRef.current.openEpisodeContext(episode)
            },
        }
        if (desktop && !epDownload) {
          if (!cells.length) {
            rows.push({ key: 'grid-' + episode.id, type: 'episodeGrid', data: { cells, cardWidth } })
          }
          cells.push(cell)
          if (cells.length === columns) cells = []
        } else {
          cells = []
          rows.push({key:episode.id,type:'episode',data:cell})
        }
      }
      if (visibleEpisodes.length === 0) {
        const status =
          (title.source === 'server' && serverDetailsLoading && online) || seasonQuery.isFetching
            ? 'loading'
            : seasonQuery.isError && online
              ? 'retry'
              : 'empty'
        rows.push({
          key: `episodes-status-${season}`,
          type: 'episodesStatus',
          data: {
            status,
            season,
            columns,
            cardWidth,
            onRetry: () => episodeActionsRef.current.retrySeason(),
          },
        })
      }
    } else if (tab === 'collection') {
      if (collectionParts.length) {
        const grid = desktop ? desktopCards(paneWidth, 'poster') : null
        const step = grid?.columns ?? 3
        rows.push({
          key: `collection-header-${collectionId ?? 'none'}`,
          type: 'collectionHeader',
          data: {
            name: collectionQuery.data?.name ?? title.tmdbCollection?.name ?? 'Collection',
            count: collectionParts.length,
          },
        })
        for (let index = 0; index < collectionParts.length; index += step) {
          const chunk = collectionParts.slice(index, index + step)
          rows.push({
            key: `collection-${chunk[0]!.id}`,
            type: 'moreRow',
            data: {
              items: chunk,
              cardWidth: grid?.cardWidth,
              onPress: (item) => episodeActionsRef.current.pushTitle(item.id),
              onLongPress: (item) => episodeActionsRef.current.openMoreContext(item),
            },
          })
        }
      } else {
        rows.push({
          key: `collection-status-${collectionId ?? 'none'}`,
          type: 'moreStatus',
          data: {
            loading: collectionLoading,
            error: collectionError,
            emptyLabel: online
              ? 'Nothing in this collection yet'
              : 'Connect to the internet to load collection movies.',
            onRetry: () => episodeActionsRef.current.retryCollection(),
          },
        })
      }
    } else if (tab === 'more') {
      if (related.length) {
        const grid = desktop ? desktopCards(paneWidth, 'poster') : null
        const step = grid?.columns ?? 3
        for (let index = 0; index < related.length; index += step) {
          const chunk = related.slice(index, index + step)
          rows.push({
            key: `more-${chunk[0]!.id}`,
            type: 'moreRow',
            data: {
              items: chunk,
              cardWidth: grid?.cardWidth,
              onPress: (item) => episodeActionsRef.current.pushTitle(item.id),
              onLongPress: (item) => episodeActionsRef.current.openMoreContext(item),
            },
          })
        }
      } else {
        rows.push({
          key: 'more-status',
          type: 'moreStatus',
          data: {
            loading: recommendationsLoading,
            error: recommendationsError,
            emptyLabel: online
              ? 'Nothing similar yet'
              : 'Connect to the internet to load recommendations.',
            onRetry: () => episodeActionsRef.current.retryRelated(),
          },
        })
      }
    } else if (tab === 'details') {
      rows.push({
        key: 'details',
        type: 'details',
        data: { version: detailsVersion, render: () => detailsRenderRef.current() },
      })
    }
    return rows
  }, [
    title,
    columns,
    paneWidth,
    headerVersion,
    detailsVersion,
    tab,
    visibleEpisodes,
    entry,
    isEpisodeWatched,
    selecting,
    selectedEpisodes,
    season,
    online,
    serverDetailsLoading,
    seasonQuery.isFetching,
    seasonQuery.isError,
    related,
    recommendationsLoading,
    recommendationsError,
    collectionId,
    collectionParts,
    collectionQuery.data?.name,
    collectionLoading,
    collectionError,
    fileAllowed,
    localPlaybackTitle,
    blockedMessage,
    previewAllowed,
    today,
    offlineDownloads,
  ])

  useEffect(() => {
    titleSource.replaceData(listItems)
  }, [listItems, titleSource])

  useEffect(() => () => titleSource.release(), [titleSource])

  const currentTitleId = title?.id
  const currentTmdbId = title?.tmdbId
  const personMatches = useMemo(() => {
    if (!selectedPerson || !currentTitleId) return []
    const needle = selectedPerson.name.toLowerCase()
    return libraryTitles.filter(
      (item) =>
        item.id !== currentTitleId &&
        !isHidden(item.id) &&
        isFamilyAllowed(item) &&
        (item.cast.some((name) => name.toLowerCase() === needle) ||
          item.castArtwork?.some((member) => member.name.toLowerCase() === needle) ||
          item.director.toLowerCase().includes(needle)),
    )
  }, [selectedPerson, libraryTitles, currentTitleId, isHidden, isFamilyAllowed])

  const personCredits = useMemo(() => {
    if (!personDetails) return []
    const matchKeys = new Set(personMatches.map((item) => mediaKey(item)))
    const libraryByKey = new Map(
      libraryTitles
        .filter((item) => !isHidden(item.id) && isFamilyAllowed(item))
        .map((item) => [mediaKey(item), item]),
    )
    return personDetails.credits
      .filter((credit) => {
        if (
          currentTmdbId &&
          credit.title.tmdbId === currentTmdbId &&
          credit.title.kind === title?.kind
        )
          return false
        if (matchKeys.has(mediaKey(credit.title))) return false
        return true
      })
      .map((credit) => {
        const localMatch = libraryByKey.get(mediaKey(credit.title))
        return { ...credit, title: localMatch ?? credit.title, inLibrary: Boolean(localMatch) }
      })
  }, [
    personDetails,
    personMatches,
    libraryTitles,
    currentTmdbId,
    title?.kind,
    isHidden,
    isFamilyAllowed,
  ])

  if (!title) {
    if (titleLoading)
      return (
        <TitleSkeleton
          onBack={() => navigation.goBack()}
          series={onlineIdentity?.kind === 'tv'}
          tint={pageTint}
          palette={palette}
        />
      )
    return (
      <View layout={{ flex: 1 }} style={{ background: colors.backdrop }}>
        {!desktop ? (
          <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16 }}>
            <BackButton onPress={() => navigation.goBack()} />
          </View>
        ) : null}
        <EmptyState
          title={titleDetailQuery.isError ? 'Could not load title' : 'Title unavailable'}
          message={titleDetailQuery.isError ? 'Check your connection and try again.' : undefined}
        />
        {isOnlineId && online ? (
          <View layout={{ paddingHorizontal: pageGutter, marginTop: 12 }}>
            <PrimaryButton label="Retry" onPress={() => void titleDetailQuery.refetch()} />
          </View>
        ) : null}
      </View>
    )
  }

  const resumeSeason = title.source === 'local' ? season : (entry?.season ?? season)
  const resumeEpisode =
    (entry?.season === resumeSeason ? entry.episode : undefined) ??
    (resumeSeason === season
      ? episodes[0]?.episode
      : (episodesFor(title, resumeSeason)[0]?.episode ??
        title.onlineEpisodes?.[resumeSeason]?.[0]?.episode)) ??
    1
  const finished = entry ? entry.position / entry.duration >= 0.95 : false
  const started = entry ? entry.position > 0 && !finished : false
  const localFileAt = (seasonNumber: number, episodeNumber: number) =>
    fileAllowed &&
    localPlaybackTitle &&
    titleHasFile(
      localPlaybackTitle,
      title.kind === 'series' ? seasonNumber : undefined,
      title.kind === 'series' ? episodeNumber : undefined,
    )
  const offlineAt = (seasonNumber: number, episodeNumber: number) => {
    const match = offlineDownloadFor(
      offlineDownloads,
      title,
      title.kind === 'series' ? seasonNumber : undefined,
      title.kind === 'series' ? episodeNumber : undefined,
    )
    return match?.status === 'completed' ? match.uri : undefined
  }
  const localAt = (seasonNumber: number, episodeNumber: number) =>
    Boolean(localFileAt(seasonNumber, episodeNumber) || offlineAt(seasonNumber, episodeNumber))
  const fallbackEpisode =
    title.kind === 'series' && !previewAllowed && !localAt(resumeSeason, resumeEpisode)
      ? title.source === 'local'
        ? episodes.find((episode) => localAt(season, episode.episode))
        : (Object.values(title.onlineEpisodes ?? {})
            .flat()
            .find((episode) => localAt(episode.season, episode.episode)) ??
          (localPlaybackTitle && fileAllowed
            ? Object.values(localPlaybackTitle.onlineEpisodes ?? {})
                .flat()
                .find((episode) =>
                  titleHasFile(localPlaybackTitle, episode.season, episode.episode),
                )
            : undefined))
      : undefined
  const playSeason = fallbackEpisode ? fallbackEpisode.season : resumeSeason
  const playEpisodeNumber = fallbackEpisode ? fallbackEpisode.episode : resumeEpisode
  const playLocally = localAt(playSeason, playEpisodeNumber)
  const canStream = (s: number, ep: number) => {
    if (!previewAllowed) return false
    if (title.kind !== 'series') return !title.releaseDate || title.releaseDate <= today
    const items = s === season ? episodes : episodesFor(title, s)
    return !upcomingLabel(title, s, ep, items.find(item => item.episode === ep), today)
  }
  const seasonUpcoming = title.kind === 'series' && episodes.length > 0 &&
    episodes.every(item => upcomingLabel(title, season, item.episode, item, today))
  const canPlay = (playSeason === season || !seasonUpcoming) &&
    (playLocally || (!seasonUpcoming && canStream(playSeason, playEpisodeNumber)))
  const actionsPending = !playLocally && (detailsPending || (previewEligible && previewAccess.pending))

  const playOnline = async (seasonNumber: number, episodeNumber: number) => {
    if (!canStream(seasonNumber, episodeNumber) || !title.tmdbId || openingPreview.current) return
    openingPreview.current = true
    setDownloadMessage('')
    const sameAccount = () => previewOwner.current.token === pebbly.token &&
      previewOwner.current.url === pebbly.url
    const tv = title.kind === 'series'
    const episodeInfo = tv ? { season: seasonNumber, episode: episodeNumber } : {}
    const resume = !tv || (entry?.season === seasonNumber && entry.episode === episodeNumber)
    try {
      const url = await previewUrl(pebbly.url, pebbly.token, {
        tmdbId: title.tmdbId, mediaType: tv ? 'tv' : 'movie', ...episodeInfo,
        position: resume ? entry?.position ?? 0 : 0,
        duration: resume ? entry?.duration ?? 0 : 0,
      })
      if (!sameAccount()) {
        openingPreview.current = false
        return
      }
      openPreview(url, (position, duration, sync) => {
        if (!sameAccount()) return
        const next = { position, duration, ...episodeInfo }
        setProgress(title.id, next)
        if (sync) syncServerProgress(title.id, next)
      }, (failed) => {
        openingPreview.current = false
        if (failed) setDownloadMessage('Could not open the online player.')
        if (sameAccount()) void syncPebbly().catch(() => {})
      }, tv ? `${title.name} · S${seasonNumber} E${episodeNumber}` : title.name)
    } catch {
      openingPreview.current = false
      setDownloadMessage('Online playback unavailable. Check your Pebbly access.')
    }
  }

  const playEpisode = (seasonNumber: number, episodeNumber: number) => {
    if (blockedMessage) return
    if (localPlaybackTitle && localFileAt(seasonNumber, episodeNumber)) {
      // A refreshed browse card may have replaced the first file chosen by detail.
      if (movieParts?.length && localPlaybackTitle.server) registerServerTitle(localPlaybackTitle)
      navigation.push('Player', {
        id: localPlaybackTitle.id,
        season: seasonNumber,
        episode: episodeNumber,
      })
    } else if (offlineAt(seasonNumber, episodeNumber)) {
      navigation.push('Player', {
        id: title.id,
        season: title.kind === 'series' ? seasonNumber : undefined,
        episode: title.kind === 'series' ? episodeNumber : undefined,
      })
    } else if (previewAllowed) {
      void playOnline(seasonNumber, episodeNumber)
    }
  }

  const canDownload =
    Platform.OS === 'android' && !!serverSession && title.source === 'server' && !blockedMessage
  const download = async (
    fileId: number,
    label: string,
    meta?: { season?: number; episode?: number },
  ) => {
    if (!serverSession || queueingDownload) return
    setQueueingDownload(true)
    setDownloadMessage('')
    try {
      await queueServerDownload(serverSession, fileId, label, title.certification, {
        titleId: title.id,
        kind: title.kind,
        tmdbId: title.tmdbId,
        season: meta?.season,
        episode: meta?.episode,
      })
      await refreshDownloads()
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : 'Could not queue the download.')
    } finally {
      setQueueingDownload(false)
    }
  }
  const downloadServerBatch = async (
    items: Array<{ fileId: number; label: string; season?: number; episode?: number }>,
  ) => {
    if (!serverSession || queueingDownload || !items.length) return
    setQueueingDownload(true)
    setDownloadMessage('')
    try {
      for (const item of items) {
        await queueServerDownload(serverSession, item.fileId, item.label, title.certification, {
          titleId: title.id,
          kind: title.kind,
          tmdbId: title.tmdbId,
          season: item.season,
          episode: item.episode,
        })
      }
      setDownloadSheetOpen(false)
      await refreshDownloads()
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : 'Could not queue the download.')
    } finally {
      setQueueingDownload(false)
    }
  }
  const downloadSingleEpisode = (ep: EpisodeSummary) => {
    const fileId = episodesFor(title, ep.season).find((item) => item.episode === ep.episode)?.fileId
    if (canDownload && fileId) {
      const label = `${title.name} · S${ep.season} E${ep.episode}${protect ? '' : ' · ' + ep.name}`
      void download(fileId, label, { season: ep.season, episode: ep.episode })
    }
  }
  const movieFileId = title.server?.fileId ?? title.server?.playFileId
  const canDownloadMovie = title.kind === 'movie' && canDownload && Boolean(movieFileId)
  const canDownloadSeries = title.kind === 'series' && canDownload

  const resuming =
    (entry?.season === playSeason && entry?.episode === playEpisodeNumber) || title.kind === 'movie'
  const playLabel = `${resuming && finished ? 'Watch again' : resuming && started ? 'Continue watching' : 'Start watching'}${title.kind === 'series' ? ` S${playSeason}E${playEpisodeNumber}` : ''}`

  const facts = [
    title.kind === 'series' ? 'TV Show' : 'Movie',
    title.year ? String(title.year) : '',
    title.certification,
    title.kind === 'series'
      ? seasonOptions.length
        ? `${seasonOptions.length} ${seasonOptions.length === 1 ? 'Season' : 'Seasons'}`
        : ''
      : title.runtime
        ? minutesLabel(title.runtime)
        : '',
  ].filter(Boolean)
  const genres = title.genres.slice(0, 3)

  const logo = title.logoPath
  const markEpisode = (episode: { id: string; season: number; episode: number }) => {
    const epWatched = isEpisodeWatched(episode.season, episode.episode)
    setEpisodeWatched(title.id, episode.season, episode.episode, !epWatched)
  }
  const toggleSelected = (id: string) => {
    setSelectedEpisodes((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    )
  }
  const startSelection = (id?: string) => {
    setSelecting(true)
    setSelectedEpisodes(id ? [id] : [])
  }
  const clearSelection = () => {
    triggerHaptic('selection')
    setSelecting(false)
    setSelectedEpisodes([])
  }
  const finishSelected = () => {
    if (!selectedEpisodes.length) return
    triggerHaptic('success')
    const chosen = visibleEpisodes.filter((episode) => selectedEpisodes.includes(episode.id))
    setEpisodesWatched(title.id, chosen, true)
    setSelecting(false)
    setSelectedEpisodes([])
  }
  episodeActionsRef.current = {
    playEpisode,
    openEpisodeContext: (episode: EpisodeSummary) => setEpisodeContext(episode),
    pauseDownloadItem: (key: string) => {
      void pauseDownload(key).catch(() => setDownloadMessage('Could not pause the download.'))
    },
    resumeDownloadItem: (item: OfflineDownload) => {
      void resumeDownload(item).catch((error) => {
        setDownloadMessage(
          error instanceof Error ? error.message : 'Could not resume the download.',
        )
      })
    },
    cancelDownloadItem: (key: string) => {
      void cancelDownload(key).catch(() => setDownloadMessage('Could not cancel the download.'))
    },
    toggleSelected,
    retrySeason: () => {
      void seasonQuery.refetch()
    },
    retryRelated: () => {
      void relatedQuery.refetch()
    },
    retryCollection: () => {
      void collectionQuery.refetch()
    },
    pushTitle: (id: string) => {
      const target = getTitle(id)
      if (target) warmTitleArt(target)
      navigation.push('Title', { id })
    },
    openMoreContext: (item: Title) => setContextTarget({ title: item }),
  }

  const downloadCard = titleDownloads.length > 0 ? (
          <TitleDownloadCard
            kind={title.kind}
            downloads={titleDownloads}
            movieDownload={movieDownload}
            onPause={(key) => {
              void pauseDownload(key).catch(() =>
                setDownloadMessage('Could not pause the download.'),
              )
            }}
            onResume={(item) => {
              void resumeDownload(item).catch((error) => {
                setDownloadMessage(
                  error instanceof Error ? error.message : 'Could not resume the download.',
                )
              })
            }}
            onCancel={(key) => {
              void cancelDownload(key).catch(() =>
                setDownloadMessage('Could not cancel the download.'),
              )
            }}
            onManage={() => setManageDownloadsOpen(true)}
          />
        ) : null
  headerRenderRef.current = () => (
    <View layout={{ paddingBottom: 16, flexDirection: 'row', flexWrap: 'wrap' }}>
      {desktop ? (
        <View
          ref={heroContextRef}
          layout={{
            width: '100%',
            minHeight: desktopHeroHeight(paneWidth, height),
            justifyContent: 'flex-end',
            alignItems: 'flex-start',
            paddingHorizontal: 32,
            paddingTop: 70,
            paddingBottom: 24,
            gap: 13,
          }}
        >
          <View ref={heroArtRef} layout={{ ...fill, overflow: 'hidden' }}>
            {artUrl ? <ArtworkImage url={artUrl} resizeMode="cover" /> : null}
            <View
              isUserInteractionEnabled={false}
              layout={fill}
              style={{
                background: gradient(
                  [rgba(colors.backdrop, 1), rgba(colors.backdrop, 0.84), rgba(colors.backdrop, 0)],
                  { x: 0, y: 0 },
                  { x: 0.82, y: 0 },
                ),
              }}
            />
            <View
              isUserInteractionEnabled={false}
              layout={fill}
              style={{
                background: gradient(
                  [rgba(colors.backdrop, 0), rgba(colors.backdrop, 1)],
                  { x: 0, y: 0.5 },
                  { x: 0, y: 1 },
                ),
              }}
            />
          </View>
          <TitleLogo
            path={logo}
            name={title.name}
            width="60%"
            height={72}
            fontSize={38}
            lineHeight={43}
            detailsPending={detailsPending}
            align="start"
            onLight={!tv && colors === palettes.light}
          />
          <Text weight="medium" fontSize={13.5} color={alphaColor(colors.ink, 0.86)} numberOfLines={1} textAlign="start">
            {[...facts, ...genres].filter(Boolean).join('  ·  ')}
          </Text>
          <View layout={{ width: '60%', maxWidth: 560, alignItems: 'flex-start' }}>
            <OverviewBlock
              overview={title.overview}
              expanded={expanded}
              overflows={overviewOverflows}
              onOverflowsChange={handleOverflowsChange}
              onToggle={() => setExpanded((value) => !value)}
              align="start"
            />
          </View>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
            <ButtonGroup>
              {!blockedMessage && !actionsPending && canPlay ? (
                <Button
                  joined
                  icon={playIcon}
                  label={
                    movieParts && movieParts.length > 1
                      ? `${playLabel} · Part ${movieParts[0].number}`
                      : playLabel
                  }
                  size="large"
                  onPress={() => playEpisode(playSeason, playEpisodeNumber)}
                />
              ) : !blockedMessage && previewEligible && actionsPending ? (
                <SkeletonBlock width={188} height={44} radius={10} />
              ) : null}
              {!blockedMessage && trailer ? (
                <Button
                  joined
                  icon={filmIcon}
                  label="Trailer"
                  variant={canPlay ? 'tonal' : 'primary'}
                  size="large"
                  onPress={() =>
                    void openTrailer(trailer).catch(() =>
                      setDownloadMessage('Could not open the trailer.'),
                    )
                  }
                />
              ) : !blockedMessage && detailsPending ? (
                <SkeletonBlock width={115} height={44} radius={10} />
              ) : null}
              <View ref={watchTrigger}>
                <WatchlistPill
                  status={watchStatus}
                  mood={watchMood}
                  onPress={() => openWatchMenu(watchTrigger.current)}
                />
              </View>
              <View ref={moreTrigger}>
                <CircleButton
                  joined
                  icon={moreIcon}
                  onPress={openMoreMenu}
                  size={44}
                  iconSize={18}
                  background={palette.tonal}
                  color={colors.ink}
                />
              </View>
            </ButtonGroup>
            {!blockedMessage &&
            !actionsPending &&
            canPlay &&
            localPlaybackTitle &&
            movieParts &&
            movieParts.length > 1 ? (
              <ButtonGroup>
                {movieParts.slice(1).map((part) => (
                  <Button
                    joined
                    key={part.number}
                    icon={playIcon}
                    label={`Part ${part.number}`}
                    variant="tonal"
                    size="large"
                    onPress={() => {
                      const name = `${localPlaybackTitle.name} · Part ${part.number}`
                      const id = `${localPlaybackTitle.id}-part-${part.number}`
                      if ('filePath' in part) {
                        navigation.push('Player', { id, offline: { uri: part.filePath, name } })
                      } else if (localPlaybackTitle.server) {
                        registerServerTitle({
                          ...localPlaybackTitle,
                          id,
                          name,
                          server: {
                            ...localPlaybackTitle.server,
                            fileId: part.fileId,
                            playFileId: part.fileId,
                          },
                        })
                        navigation.push('Player', { id })
                      }
                    }}
                  />
                ))}
              </ButtonGroup>
            ) : null}
          </View>
          {downloadCard}
          {downloadMessage ? (
            <View layout={{ width: '60%', maxWidth: 560 }}>
              <Notice message={downloadMessage} tone="danger" />
            </View>
          ) : null}
        </View>
      ) : <>
      <View
        layout={{ width: wideTitle ? '46%' : '100%', height: 440 + insets.top, overflow: 'hidden' }}
      >
        <View ref={heroArtRef} layout={fill}>
          {artUrl ? (
            <>
              {hasPosterHero ? (
                <View
                  layout={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }}
                >
                  <ArtworkImage url={artUrl} resizeMode="cover" />
                </View>
              ) : (
                <ArtworkImage url={artUrl} resizeMode="cover" />
              )}
              <View layout={fill} style={{ background: heroFade }} />
            </>
          ) : null}
          <View
            layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 56 }}
            style={{ background: gradient([rgba(colors.backdrop, 0.4), rgba(colors.backdrop, 0)]) }}
          />
        </View>
        <View
          layout={{
            position: 'absolute',
            bottom: 28,
            left: pageGutter,
            right: pageGutter,
            alignItems: 'center',
          }}
        >
          <TitleLogo
            path={logo}
            name={title.name}
            width="78%"
            height={92}
            fontSize={34}
            lineHeight={40}
            detailsPending={detailsPending}
          />
        </View>
      </View>

      <View
        layout={{
          width: wideTitle ? '54%' : '100%',
          paddingHorizontal: pageGutter,
          gap: 18,
          paddingTop: wideTitle ? insets.top + 64 : 16,
        }}
      >
        {detailsPending ? (
          <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <View
              layout={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                overflow: 'hidden',
              }}
              style={{ cornerRadius: 999 }}
            >
              <SkeletonBlock width={64} height={30} radius={7} />
              <SkeletonBlock width={48} height={30} radius={7} />
              <SkeletonBlock width={84} height={30} radius={7} />
              <SkeletonBlock width={54} height={30} radius={7} />
            </View>
            <View
              layout={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                overflow: 'hidden',
              }}
              style={{ cornerRadius: 999 }}
            >
              <SkeletonBlock width={72} height={30} radius={7} />
              <SkeletonBlock width={58} height={30} radius={7} />
              <SkeletonBlock width={68} height={30} radius={7} />
            </View>
          </View>
        ) : (
          <View layout={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <FactBar
              facts={[
                ...facts.map((fact) => ({ label: fact })),
                ...(title.rating > 0 ? [{ icon: starIcon, label: title.rating.toFixed(1) }] : []),
              ]}
            />
            {genres.length ? (
              <FactBar facts={genres.map((genre) => ({ label: genre }))} height={30} />
            ) : null}
          </View>
        )}

        <View layout={{ alignItems: 'center' }}>
          <View ref={watchTrigger}>
            <WatchlistPill
              status={watchStatus}
              mood={watchMood}
              onPress={() => openWatchMenu(watchTrigger.current)}
            />
          </View>
        </View>

        {downloadCard}
        {downloadMessage ? <Notice message={downloadMessage} tone="danger" /> : null}
        <OverviewBlock
          overview={title.overview}
          expanded={expanded}
          overflows={overviewOverflows}
          onOverflowsChange={handleOverflowsChange}
          onToggle={() => setExpanded((value) => !value)}
        />
      </View>
      </>}
      <View layout={{ width: '100%', paddingHorizontal: pageGutter, paddingTop: desktop ? 10 : 18 }}>
        <TabSwipeArea controller={tabSwipeController}>
          <View layout={{ gap: 18 }}>
            <SwipeTabBar options={detailTabOptions} value={tab} onChange={setTab} />
            {tab === 'episodes' && title.kind === 'series' ? (
              <View
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <View ref={seasonTrigger} layout={{ flex: 1, flexShrink: 1 }}>
                  <Pressable
                    onPress={() => openSeasonMenu('season', seasonTrigger.current)}
                    haptic="light"
                    layout={{
                      minHeight: controlHeight,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      alignSelf: 'flex-start',
                      paddingHorizontal: 16,
                    }}
                    style={{ background: colors.tonal, cornerRadius: 999 }}
                  >
                    <Text
                      weight="bold"
                      fontSize={desktop ? 13 : 14.5}
                      color={colors.ink}
                      numberOfLines={1}
                    >{`Season ${season}`}</Text>
                    {activeSeason?.episodes || episodes.length ? (
                      <Text
                        weight="medium"
                        fontSize={desktop ? 12 : 13.5}
                        color={colors.muted}
                      >{`(${activeSeason?.episodes || episodes.length})`}</Text>
                    ) : null}
                    <Icon source={chevronDownIcon} size={desktop ? 14 : 17} color={colors.muted} />
                  </Pressable>
                </View>
                <View
                  layout={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 3,
                    overflow: 'hidden',
                  }}
                  style={{ cornerRadius: 999 }}
                >
                  <View ref={sortTrigger}>
                    <Pressable
                      onPress={() => openSeasonMenu('sort', sortTrigger.current)}
                      haptic="light"
                      pressScale={0.95}
                      layout={{
                        width: desktop ? 40 : 46,
                        height: controlHeight,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      style={{ background: colors.tonal, cornerRadius: 10 }}
                    >
                      <Icon source={arrowUpDownIcon} size={desktop ? 15 : 18} color={colors.ink} />
                    </Pressable>
                  </View>
                  <View ref={actionsTrigger}>
                    <Pressable
                      onPress={() => openSeasonMenu('actions', actionsTrigger.current)}
                      haptic="light"
                      pressScale={0.95}
                      layout={{
                        width: desktop ? 40 : 46,
                        height: controlHeight,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      style={{ background: colors.tonal, cornerRadius: 10 }}
                    >
                      <Icon source={moreIcon} size={desktop ? 16 : 19} color={colors.ink} />
                    </Pressable>
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        </TabSwipeArea>
      </View>
    </View>
  )

  const castList = cast.length
    ? cast
    : title.cast.map((name) => ({ name, character: '', profile: null }))

  const releaseLabel = formatReleaseDate(title.releaseDate, title.year)

  // Each name already has a 48-point touch target, including the row's vertical padding.
  const isPeopleRow = (label: string) =>
    directors.length > 0 && (label === 'Creator' || label === 'Director')
  const detailRows: Array<{ label: string; value: string; rating?: number }> = [
    title.director || directors.length
      ? { label: title.kind === 'series' ? 'Creator' : 'Director', value: title.director }
      : null,
    releaseLabel
      ? { label: title.kind === 'series' ? 'First Aired' : 'Released', value: releaseLabel }
      : null,
    title.certification ? { label: 'Age Rating', value: title.certification } : null,
    title.runtime > 0
      ? {
          label: 'Runtime',
          value:
            title.kind === 'series' ? `${title.runtime} min / ep` : minutesLabel(title.runtime),
        }
      : null,
    title.kind === 'series' && seasonOptions.length
      ? {
          label: 'Seasons',
          value: `${seasonOptions.length} (${totalEpisodes({ ...title, seasons: seasonOptions })} episodes)`,
        }
      : null,
    title.genres.length > 0 ? { label: 'Genres', value: title.genres.join(', ') } : null,
    title.rating > 0
      ? {
          label: 'Rating',
          value: `${(title.rating / 2).toFixed(1)} / 5`,
          rating: title.rating,
        }
      : null,
    title.country ? { label: 'Country', value: title.country } : null,
  ].filter((row): row is { label: string; value: string; rating?: number } => Boolean(row))

  detailsRenderRef.current = () => {
    if (detailsPending) {
      if (desktop)
        return (
          <View layout={{ paddingTop: 4 }}>
            <DesktopFactsSkeleton />
          </View>
        )
      return (
        <View layout={{ gap: 22, paddingTop: 4 }}>
          <View layout={{ paddingHorizontal: pageGutter }}>
            <View
              layout={{ overflow: 'hidden', gap: metrics.groupGap }}
              style={{ cornerRadius: metrics.groupRadius }}
            >
              {[0, 1, 2, 3, 4].map((index) => (
                <View
                  key={index}
                  layout={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                  }}
                  style={{ background: colors.surface, cornerRadius: metrics.rowRadius }}
                >
                  <SkeletonBlock width={72} height={13} radius={4} />
                  <SkeletonBlock width="58%" height={15} radius={4} />
                </View>
              ))}
            </View>
          </View>
          <View layout={{ gap: 12, paddingHorizontal: pageGutter }}>
            <SkeletonBlock width={116} height={18} radius={5} />
            <View layout={{ flexDirection: 'row', gap: 12 }}>
              {[0, 1, 2].map((index) => (
                <View key={index} layout={{ width: 100, gap: 6 }}>
                  <SkeletonBlock width={100} height={150} radius={12} />
                  <SkeletonBlock width="84%" height={12} radius={3} />
                  <SkeletonBlock width="62%" height={10} radius={3} />
                </View>
              ))}
            </View>
          </View>
        </View>
      )
    }
    if (detailsError) {
      return (
        <View layout={{ paddingHorizontal: pageGutter, gap: 10 }}>
          <PrimaryButton
            label="Retry loading details"
            onPress={() => void titleDetailQuery.refetch()}
          />
        </View>
      )
    }
    return (
      <TabContentTransition tabKey={tab} direction={lastDirection}>
        <View layout={{ gap: 22, paddingTop: 4 }}>
          {title.tagline ? (
            <View layout={{ paddingHorizontal: pageGutter }}>
              <Text
                weight="medium"
                fontSize={15}
                lineHeight={22}
                color={alphaColor(colors.ink, 0.72)}
              >
                {`“${title.tagline}”`}
              </Text>
            </View>
          ) : null}

          {detailRows.length > 0 ? (
            <View layout={{ paddingHorizontal: pageGutter }}>
              <View
                layout={desktop
                  ? { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 18 }
                  : { overflow: 'hidden', gap: metrics.groupGap }}
                style={{ cornerRadius: desktop ? 0 : metrics.groupRadius }}
              >
                {detailRows.map((row) => (
                  <View
                    key={row.label}
                    layout={desktop ? { width: '48%', gap: 6 } : {
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      gap: 12,
                      paddingHorizontal: 16,
                      paddingVertical: isPeopleRow(row.label) ? 0 : 14,
                    }}
                    style={{ background: desktop ? 'transparent' : colors.surface, cornerRadius: metrics.rowRadius }}
                  >
                    <Text
                      weight="medium"
                      fontSize={13}
                      color={colors.muted}
                      layout={desktop ? {} : { width: 86, paddingTop: isPeopleRow(row.label) ? 16 : 2 }}
                    >
                      {row.label}
                    </Text>
                    <View
                      layout={{
                        flex: desktop ? undefined : 1,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      {row.rating != null ? <StarRating rating={row.rating} /> : null}
                      {isPeopleRow(row.label) ? (
                        <View
                          layout={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            flexShrink: 1,
                          }}
                        >
                          {directors.map(({ id, name }, index) => (
                            <Pressable
                              key={id ?? name}
                              enforceMinSize={!desktop}
                              layout={{ justifyContent: 'center', flexShrink: 1 }}
                              onPress={() =>
                                setSelectedPerson({ id, name, character: '', profile: null })
                              }
                            >
                              <Text
                                weight="bold"
                                fontSize={14.5}
                                lineHeight={20}
                                color={colors.ink}
                              >
                                {index < directors.length - 1 ? `${name}, ` : name}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Text
                          weight="bold"
                          fontSize={14.5}
                          lineHeight={20}
                          color={colors.ink}
                          layout={{ flexShrink: 1 }}
                        >
                          {row.value}
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {castList.length > 0 ? (
            <CastRow
              people={castList}
              onSelect={(person) => setSelectedPerson(person)}
              onHorizontalScroll={suppressSwipe}
            />
          ) : null}

          {posters.length ? (
            <ArtworkRow
              kind="Posters"
              paths={posters}
              onOpen={setViewer}
              onHorizontalScroll={suppressSwipe}
            />
          ) : null}
          {backdrops.length ? (
            <ArtworkRow
              kind="Backdrops"
              paths={backdrops}
              onOpen={setViewer}
              onHorizontalScroll={suppressSwipe}
            />
          ) : null}

          {collection ? (
            <View layout={{ paddingHorizontal: pageGutter }}>
              <Pressable
                onPress={() => navigation.push('CustomCollection', { id: collection.id })}
                haptic="light"
                pressScale={0.98}
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                  borderWidth: metrics.hairline,
                }}
                style={{ background: colors.surface, borderColor: colors.line, cornerRadius: 20 }}
              >
                <View
                  layout={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
                  style={{ background: colors.elevated, cornerRadius: 12 }}
                >
                  <Icon source={collectionsIcon} size={19} color={colors.ink} />
                </View>
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink}>
                    {collection.name}
                  </Text>
                  <Text
                    weight="regular"
                    fontSize={12}
                    color={colors.muted}
                  >{`${collection.titleIds.length} titles in this collection`}</Text>
                </View>
                <Icon source={chevronRight} size={18} color={colors.muted} />
              </Pressable>
            </View>
          ) : null}
        </View>
      </TabContentTransition>
    )
  }

  const stickyBackdrop =
    artUrl && !wideTitle ? (
      <View layout={{ height: 440 + insets.top, overflow: 'hidden' }}>
        {hasPosterHero ? (
          <View layout={{ position: 'absolute', top: 0, left: 0, right: 0, aspectRatio: 2 / 3 }}>
            <ArtworkImage url={artUrl} resizeMode="cover" />
          </View>
        ) : (
          <ArtworkImage url={artUrl} resizeMode="cover" />
        )}
        <View layout={fill} style={{ background: heroFade }} />
        <View
          layout={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 56 }}
          style={{ background: gradient([rgba(colors.backdrop, 0.4), rgba(colors.backdrop, 0)]) }}
        />
      </View>
    ) : undefined

  const dockClearance = selecting || blockedMessage || (!desktop && (actionsPending || canPlay || trailer)) ? 76 : 0
  return (
    <View layout={{ flex: 1 }} style={{ background: colors.backdrop }}>
      <View layout={{ flex: 1 }} isUserInteractionEnabled={!viewingArtwork}>
        <PullToRefresh
          onRefresh={handleRefresh}
          enabled={
            !viewingArtwork &&
            !selecting &&
            !menuOpen &&
            !watchMenu &&
            !seasonMenu &&
            !selectedPerson &&
            !episodeContext &&
            !contextTarget &&
            !downloadSheetOpen &&
            !manageDownloadsOpen
          }
          indicatorTop={insets.top + 14}
          capsuleColor={palette.tonal}
          capsuleBorder={palette.border}
          stickyBackdrop={stickyBackdrop}
          heroArtRef={heroArtRef}
        >
          <TitleSwipeContext.Provider value={tabSwipeController}>
            <List
              layout={{ flex: 1 }}
              estimatedItemSize={120}
              dataSource={titleSource}
              renderers={titleRenderers}
              onScroll={desktop ? (event) => setScrolledDown(event.contentOffset.y >= 34) : undefined}
              contentPadding={{ bottom: desktop && !dockClearance ? 40 : 116 }}
              showsVerticalScrollIndicator={desktop}
            />
          </TitleSwipeContext.Provider>
        </PullToRefresh>
      </View>
      {!desktop ? <TopFade color={colors.backdrop} /> : null}

      {!desktop ? (
        <View
          layout={{
            position: 'absolute',
            top: insets.top + 12,
            left: 16,
            right: 16,
            flexDirection: 'row',
            justifyContent: 'space-between',
          }}
        >
          <BackButton onPress={() => navigation.goBack()} />
          <View ref={moreTrigger}>
            <CircleButton
              icon={moreIcon}
              onPress={openMoreMenu}
              size={48}
              iconSize={20}
              background={palette.tonal}
              color={colors.ink}
              border={palette.border}
            />
          </View>
        </View>
      ) : null}

      {selecting ? (
        <View
          layout={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(insets.bottom, 12),
            padding: 8,
            flexDirection: 'row',
            justifyContent: 'flex-end',
            gap: 10,
            borderWidth: metrics.hairline,
          }}
          style={{
            background: palette.surface,
            borderColor: palette.border,
            cornerRadius: 999,
            boxShadow: colors.shadows.dockShadow,
          }}
        >
          <View layout={{ flex: desktop ? undefined : 1 }}>
            <SecondaryButton label="Clear" onPress={clearSelection} />
          </View>
          <View layout={{ flex: desktop ? undefined : 1 }}>
            <PrimaryButton
              label="Mark as finished"
              onPress={finishSelected}
              disabled={!selectedEpisodes.length}
              haptic="success"
            />
          </View>
        </View>
      ) : blockedMessage ? (
        <View
          layout={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(insets.bottom, 12),
            padding: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            borderWidth: metrics.hairline,
          }}
          style={{
            background: palette.surface,
            borderColor: palette.border,
            cornerRadius: 999,
            boxShadow: colors.shadows.dockShadow,
          }}
        >
          <View
            layout={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingLeft: 12,
              paddingRight: 4,
            }}
          >
            <Icon
              source={blockedReason === 'family' ? lockIcon : eyeOffIcon}
              size={16}
              color={colors.muted}
            />
            <Text
              weight="bold"
              fontSize={14}
              lineHeight={18}
              color={colors.ink}
              numberOfLines={1}
              layout={{ flex: 1 }}
            >
              {blockedMessage}
            </Text>
          </View>
          <Button
            label="Settings"
            variant="tonal"
            background={palette.elevated}
            onPress={() =>
              openSettings(blockedReason === 'family' ? 'family' : 'hidden')
            }
          />
        </View>
      ) : !desktop && (actionsPending || canPlay || trailer) ? (
        <View
          layout={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: Math.max(insets.bottom, 12),
            padding: 8,
            borderWidth: metrics.hairline,
          }}
          style={{
            background: palette.surface,
            borderColor: palette.border,
            cornerRadius: 999,
            boxShadow: colors.shadows.dockShadow,
          }}
        >
          {actionsPending ? (
            <SkeletonBlock width="100%" height={48} radius={24} />
          ) : (
            <ButtonGroup>
              {canPlay ? (
                <Button
                  joined
                  full
                  icon={playIcon}
                  label={playLocally ? playLabel : resuming && started ? 'Resume online' : 'Play online'}
                  onPress={() => playEpisode(playSeason, playEpisodeNumber)}
                />
              ) : null}
              {trailer ? (
                <Button
                  joined
                  full={!canPlay}
                  icon={filmIcon}
                  label="Trailer"
                  variant={canPlay ? 'tonal' : 'primary'}
                  background={canPlay ? palette.elevated : undefined}
                  onPress={() => {
                    void openTrailer(trailer).catch(() =>
                      setDownloadMessage('Could not open the trailer.'),
                    )
                  }}
                />
              ) : null}
            </ButtonGroup>
          )}
        </View>
      ) : null}

      {seasonMenu?.kind === 'season' ? (
        <FloatingMenu
          height={seasonOptions.length * (48 + metrics.groupGap) - metrics.groupGap}
          persistentScrollBar
          anchor={seasonMenu.anchor}
          bottomClearance={dockClearance}
          width={244}
          surface={palette.surface}
          borderColor={palette.border}
          onClose={() => setSeasonMenu(null)}
        >
          {seasonOptions.map((seasonInfo) => (
            <FloatingMenuItem
              key={seasonInfo.number}
              label={`Season ${seasonInfo.number} (${seasonInfo.episodes})`}
              selected={seasonInfo.number === season}
              background={palette.elevated}
              onPress={() => {
                if (desktop) setTab('episodes')
                setSeason(seasonInfo.number)
                setSelectedEpisodes([])
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'sort' ? (
        <FloatingMenu
          anchor={seasonMenu.anchor}
          bottomClearance={dockClearance}
          align="end"
          width={184}
          surface={palette.surface}
          borderColor={palette.border}
          onClose={() => setSeasonMenu(null)}
        >
          {(['oldest', 'newest'] as const).map((order) => (
            <FloatingMenuItem
              key={order}
              label={order === 'oldest' ? 'Oldest first' : 'Newest first'}
              selected={episodeSort === order}
              background={palette.elevated}
              onPress={() => {
                setEpisodeSort(order)
                setSeasonMenu(null)
              }}
            />
          ))}
        </FloatingMenu>
      ) : null}

      {seasonMenu?.kind === 'actions' ? (
        <FloatingMenu
          anchor={seasonMenu.anchor}
          bottomClearance={dockClearance}
          align="end"
          width={244}
          surface={palette.surface}
          borderColor={palette.border}
          onClose={() => setSeasonMenu(null)}
        >
          {canDownloadSeries ? (
            <FloatingMenuItem
              label={`Download Season ${season}`}
              icon={downloadIcon}
              background={palette.elevated}
              onPress={() => {
                setSeasonMenu(null)
                setDownloadSheetOpen(true)
              }}
            />
          ) : null}
          <FloatingMenuItem
            label={seasonWatched ? 'Mark as unseen' : 'Mark as seen'}
            icon={seasonWatched ? eyeOffIcon : plusIcon}
            background={palette.elevated}
            onPress={toggleSeasonWatched}
          />
          <FloatingMenuItem
            label="Select episodes"
            icon={checkIcon}
            background={palette.elevated}
            onPress={() => {
              setSeasonMenu(null)
              startSelection()
            }}
          />
          {localPlaybackTitle && localPlaybackTitle.source === 'local' ? (() => {
            const seasonTargets = localEpisodeDeleteTargets(
              localPlaybackTitle,
              libraryRoots,
              episodesFor(localPlaybackTitle, season).map((ep) => ({
                season: ep.season,
                episode: ep.episode,
              })),
            )
            if (!seasonTargets?.fileUris.length) return null
            const totalFiles = localTitleDeleteTargets(localPlaybackTitle, libraryRoots)?.fileUris.length ?? 0
            return (
              <FloatingMenuItem
                label={`Delete Season ${season}`}
                icon={trashIcon}
                danger
                background={palette.elevated}
                onPress={() => {
                  setSeasonMenu(null)
                  setLocalDeleteError('')
                  setLocalDeleteConfirm({
                    label: `Delete Season ${season}?`,
                    message:
                      seasonTargets.fileUris.length === 1
                        ? 'This permanently deletes 1 episode file from your device.'
                        : `This permanently deletes all ${seasonTargets.fileUris.length} episode files in Season ${season} from your device.`,
                    targets: seasonTargets,
                    closesTitle:
                      localPlaybackTitle.id === title.id &&
                      seasonTargets.fileUris.length >= totalFiles,
                  })
                }}
              />
            )
          })() : null}
        </FloatingMenu>
      ) : null}

      {menuOpen ? (
        desktop && desktopMenuAnchor ? (
          <FloatingMenu
            anchor={desktopMenuAnchor}
            align="start"
            width={244}
            surface={palette.surface}
            borderColor={palette.border}
            onClose={() => setMenuOpen(false)}
          >
            <ActionRow
              icon={
                watchStatus ? (watchStatus === 'watching' ? playIcon : checkIcon) : plusIcon
              }
              label={watchStatus ? 'Watchlist options' : 'Add to Watchlist'}
              onPress={() => {
                setMenuOpen(false)
                openWatchMenu(moreTrigger.current, 'start')
              }}
            />
            {canDownloadMovie ? (
              <ActionRow
                icon={downloadIcon}
                label={movieDownload ? 'Manage download' : 'Download'}
                onPress={() => {
                  setMenuOpen(false)
                  if (movieDownload) setManageDownloadsOpen(true)
                  else void download(title.server!.fileId!, title.name)
                }}
              />
            ) : canDownloadSeries ? (
              <ActionRow
                icon={downloadIcon}
                label={titleDownloads.length > 0 ? 'Manage downloads' : 'Download'}
                onPress={() => {
                  setMenuOpen(false)
                  if (titleDownloads.length > 0) setManageDownloadsOpen(true)
                  else setDownloadSheetOpen(true)
                }}
              />
            ) : null}
            {title.source === 'local' ? (
              <ActionRow
                icon={searchIcon}
                label={title.tmdbId ? 'Edit title match' : 'Identify / edit'}
                onPress={() => {
                  setMenuOpen(false)
                  navigation.push('IdentifyTitle', { id: title.id })
                }}
              />
            ) : null}
            {!collectionsSynced || title.tmdbId ? (
              <ActionRow
                icon={collectionsIcon}
                label="Add to collection"
                onPress={() => {
                  setMenuOpen(false)
                  if (customCollections.length) {
                    navigation.navigate('CustomCollection', { add: title.id })
                  } else {
                    navigation.navigate('CustomCollection', { create: true, add: title.id })
                  }
                }}
              />
            ) : null}
            <ActionRow
              icon={isHidden(title.id) ? plusIcon : eyeOffIcon}
              label={isHidden(title.id) ? 'Restore' : 'Hide this title'}
              danger={!isHidden(title.id)}
              onPress={() => {
                const hiding = !isHidden(title.id)
                toggleHidden(title.id)
                setMenuOpen(false)
                if (hiding) navigation.goBack()
              }}
            />
            {canDeleteLocal ? (
              <ActionRow
                icon={trashIcon}
                label="Delete from device"
                danger
                onPress={() => {
                  setMenuOpen(false)
                  setContextTarget({
                    title,
                    initialMode: 'delete',
                    onDeleted: () => navigation.goBack(),
                  })
                }}
              />
            ) : null}
          </FloatingMenu>
        ) : (
        <View layout={fill}>
          <Pressable
            onPress={() => setMenuOpen(false)}
            layout={fill}
            pressScale={1}
            pressOpacity={1}
          />
          <View
            layout={{
              position: 'absolute',
              top: insets.top + 68,
              right: 16,
              width: 244,
              padding: 6,
              borderWidth: metrics.hairline,
            }}
            style={{
              background: palette.surface,
              borderColor: palette.border,
              cornerRadius: 22,
              boxShadow: colors.shadows.menuShadow,
            }}
          >
            <View
              layout={{ overflow: 'hidden', gap: metrics.groupGap }}
              style={{ cornerRadius: 16 }}
            >
              <ActionRow
                icon={watchStatus ? watchStatusOption(watchStatus).icon : bookmarkIcon}
                label={
                  watchStatus
                    ? `Watchlist: ${watchStatusOption(watchStatus).label}`
                    : 'Add to Watchlist'
                }
                onPress={() => {
                  setMenuOpen(false)
                  openWatchMenu(moreTrigger.current, 'end')
                }}
              />
              {canDownloadMovie ? (
                <ActionRow
                  icon={movieDownload?.status === 'completed' ? slidersIcon : downloadIcon}
                  label={
                    movieDownload
                      ? movieDownload.status === 'completed'
                        ? 'Manage download'
                        : movieDownload.status === 'paused'
                          ? `Download paused · ${downloadPercent(movieDownload)}%`
                          : movieDownload.status === 'downloading'
                            ? `Downloading · ${downloadPercent(movieDownload)}%`
                            : movieDownload.status === 'queued'
                              ? 'Download queued'
                              : 'Retry download'
                      : queueingDownload
                        ? 'Queueing…'
                        : 'Download'
                  }
                  onPress={() => {
                    setMenuOpen(false)
                    if (movieDownload && movieDownload.status !== 'failed') {
                      setManageDownloadsOpen(true)
                    } else if (canDownload && movieFileId) {
                      void download(movieFileId, title.name)
                    }
                  }}
                />
              ) : canDownloadSeries ? (
                <ActionRow
                  icon={downloadIcon}
                  label={titleDownloads.length > 0 ? 'Manage downloads' : 'Download'}
                  onPress={() => {
                    setMenuOpen(false)
                    if (titleDownloads.length > 0) setManageDownloadsOpen(true)
                    else setDownloadSheetOpen(true)
                  }}
                />
              ) : null}
              {title.source === 'local' ? (
                <ActionRow
                  icon={searchIcon}
                  label={title.tmdbId ? 'Edit title match' : 'Identify / edit'}
                  onPress={() => {
                    setMenuOpen(false)
                    navigation.push('IdentifyTitle', { id: title.id })
                  }}
                />
              ) : null}
              {!collectionsSynced || title.tmdbId ? (
                <ActionRow
                  icon={collectionsIcon}
                  label="Add to collection"
                  onPress={() => {
                    setMenuOpen(false)
                    if (customCollections.length) {
                      navigation.navigate('CustomCollection', { add: title.id })
                    } else {
                      navigation.navigate('CustomCollection', { create: true, add: title.id })
                    }
                  }}
                />
              ) : null}
              <ActionRow
                icon={isHidden(title.id) ? plusIcon : eyeOffIcon}
                label={isHidden(title.id) ? 'Restore' : 'Hide this title'}
                onPress={() => {
                  const hiding = !isHidden(title.id)
                  toggleHidden(title.id)
                  setMenuOpen(false)
                  if (hiding) navigation.goBack()
                }}
              />
              {canDeleteLocal ? (
                <ActionRow
                  icon={trashIcon}
                  label="Delete from device"
                  danger
                  onPress={() => {
                    setMenuOpen(false)
                    setContextTarget({
                      title,
                      initialMode: 'delete',
                      onDeleted: () => navigation.goBack(),
                    })
                  }}
                />
              ) : null}
            </View>
          </View>
        </View>
        )
      ) : null}

      {watchMenu && watchStatus ? (
        <FloatingMenu
          anchor={watchMenu.anchor}
          align={watchMenu.align}
          width={244}
          surface={palette.surface}
          borderColor={palette.border}
          onClose={() => setWatchMenu(null)}
        >
          {watchStatusOptions
            .filter((option) => !option.seriesOnly || title.kind === 'series')
            .map((option) => (
              <FloatingMenuItem
                key={option.value}
                label={option.label}
                icon={option.icon}
                selected={watchStatus === option.value}
                background={palette.elevated}
                onPress={() => {
                  setWatchStatus(title.id, option.value)
                  setWatchMenu(null)
                }}
              />
            ))}
          <Text
            weight="bold"
            fontSize={11}
            color={colors.muted}
            layout={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 }}
          >
            MOOD
          </Text>
          {watchMoodOptions.map((option) => (
            <FloatingMenuItem
              key={option.value}
              label={option.label}
              icon={option.icon}
              selected={watchMood === option.value}
              background={palette.elevated}
              onPress={() => {
                setMood(title.id, option.value)
                setWatchMenu(null)
              }}
            />
          ))}
          {watchMood ? (
            <FloatingMenuItem
              label="No mood"
              icon={noMoodIcon}
              background={palette.elevated}
              onPress={() => {
                setMood(title.id, null)
                setWatchMenu(null)
              }}
            />
          ) : null}
          <View layout={{ height: 6 }} />
          <FloatingMenuItem
            label="Remove from Watchlist"
            icon={trashIcon}
            background={palette.elevated}
            onPress={() => {
              removeWatchlist(title.id)
              setWatchMenu(null)
            }}
          />
        </FloatingMenu>
      ) : null}

      <CenterMenuModal
        open={Boolean(episodeContext)}
        title={
          episodeContext
            ? protect && !isEpisodeWatched(episodeContext.season, episodeContext.episode)
              ? `S${episodeContext.season} E${episodeContext.episode}`
              : `S${episodeContext.season} E${episodeContext.episode} · ${episodeContext.name}`
            : undefined
        }
        onClose={() => setEpisodeContext(null)}
      >
        {episodeContext
          ? (() => {
              const fileId = episodesFor(title, episodeContext.season).find(
                (entry) => entry.episode === episodeContext.episode,
              )?.fileId
              const epDownload = offlineDownloadFor(
                offlineDownloads,
                title,
                episodeContext.season,
                episodeContext.episode,
              )
              const epDownloaded = epDownload?.status === 'completed' && Boolean(epDownload.uri)
              const epActive =
                epDownload?.status === 'downloading' || epDownload?.status === 'queued'
              const epPaused = epDownload?.status === 'paused'
              const showDownload =
                !epDownloaded && !epActive && !epPaused && canDownload && Boolean(fileId)
              return (
                <View
                  layout={{ overflow: 'hidden', gap: metrics.groupGap }}
                  style={{ cornerRadius: 18 }}
                >
                  {epActive ? (
                    <>
                      <ActionRow
                        label={epDownload.status === 'downloading'
                            ? `Pause download (${downloadPercent(epDownload)}%)`
                            : 'Pause download'}
                        icon={pauseIcon}
                        onPress={() => {
                          const key = epDownload.key
                          setEpisodeContext(null)
                          void pauseDownload(key).catch(() =>
                            setDownloadMessage('Could not pause the download.'),
                          )
                        }}
                      />
                      <ActionRow
                        label="Cancel download"
                        icon={closeIcon}
                        danger
                        onPress={() => {
                          const key = epDownload.key
                          setEpisodeContext(null)
                          void cancelDownload(key).catch(() =>
                            setDownloadMessage('Could not cancel the download.'),
                          )
                        }}
                      />
                    </>
                  ) : epPaused ? (
                    <>
                      <ActionRow
                        label={downloadPercent(epDownload) > 0
                            ? `Resume download (${downloadPercent(epDownload)}%)`
                            : 'Resume download'}
                        icon={playIcon}
                        onPress={() => {
                          const item = epDownload
                          setEpisodeContext(null)
                          void resumeDownload(item).catch((error) => {
                            setDownloadMessage(
                              error instanceof Error
                                ? error.message
                                : 'Could not resume the download.',
                            )
                          })
                        }}
                      />
                      <ActionRow
                        label="Cancel download"
                        icon={closeIcon}
                        danger
                        onPress={() => {
                          const key = epDownload.key
                          setEpisodeContext(null)
                          void cancelDownload(key).catch(() =>
                            setDownloadMessage('Could not cancel the download.'),
                          )
                        }}
                      />
                    </>
                  ) : epDownloaded ? (
                    <ActionRow
                      label="Remove download"
                      icon={trashIcon}
                      danger
                      onPress={() => {
                        const key = epDownload.key
                        setEpisodeContext(null)
                        void cancelDownload(key).catch(() =>
                          setDownloadMessage('Could not remove the download.'),
                        )
                      }}
                    />
                  ) : showDownload ? (
                    <ActionRow
                      label={epDownload?.status === 'failed' ? 'Retry download' : 'Download episode'}
                      icon={downloadIcon}
                      onPress={() => {
                        const ep = episodeContext
                        setEpisodeContext(null)
                        downloadSingleEpisode(ep)
                      }}
                      disabled={queueingDownload}
                    />
                  ) : null}
                  <ActionRow
                    label={
                      isEpisodeWatched(episodeContext.season, episodeContext.episode)
                        ? 'Mark as unwatched'
                        : 'Mark as watched'
                    }
                    icon={checkIcon}
                    onPress={() => {
                      markEpisode(episodeContext)
                      setEpisodeContext(null)
                    }}
                  />
                  {localPlaybackTitle && localPlaybackTitle.source === 'local' ? (() => {
                    const epTargets = localEpisodeDeleteTargets(localPlaybackTitle, libraryRoots, [
                      { season: episodeContext.season, episode: episodeContext.episode },
                    ])
                    if (!epTargets?.fileUris.length) return null
                    const totalFiles =
                      localTitleDeleteTargets(localPlaybackTitle, libraryRoots)?.fileUris.length ?? 0
                    return (
                      <ActionRow
                        label="Delete from device"
                        icon={trashIcon}
                        danger
                        onPress={() => {
                          const ep = episodeContext
                          setEpisodeContext(null)
                          setLocalDeleteError('')
                          setLocalDeleteConfirm({
                            label: `Delete S${ep.season} E${ep.episode}?`,
                            message: 'This permanently deletes this episode file from your device.',
                            targets: epTargets,
                            closesTitle:
                              localPlaybackTitle.id === title.id &&
                              epTargets.fileUris.length >= totalFiles,
                          })
                        }}
                      />
                    )
                  })() : null}
                </View>
              )
            })()
          : null}
      </CenterMenuModal>
      <CenterMenuModal
        open={Boolean(localDeleteConfirm)}
        title={localDeleteConfirm?.label}
        confirm
        onClose={() => {
          if (!localDeleting) setLocalDeleteConfirm(null)
        }}
      >
        {localDeleteConfirm ? (
          <ConfirmPrompt
            message={localDeleteConfirm.message}
            error={localDeleteError}
            label={localDeleting ? 'Deleting…' : 'Delete permanently'}
            icon={trashIcon}
            busy={localDeleting}
            onConfirm={() => {
              if (localDeleting) return
              const confirm = localDeleteConfirm
              setLocalDeleting(true)
              setLocalDeleteError('')
              void deleteLocalFiles(confirm.targets)
                .then(() => {
                  triggerHaptic('success')
                  setLocalDeleteConfirm(null)
                  if (confirm.closesTitle) navigation.goBack()
                })
                .catch((error) => {
                  setLocalDeleteError(
                    error instanceof Error ? error.message : 'Could not delete the file.',
                  )
                })
                .finally(() => setLocalDeleting(false))
            }}
            onCancel={() => setLocalDeleteConfirm(null)}
          />
        ) : null}
      </CenterMenuModal>
      <BottomSheet
        open={downloadSheetOpen && canDownloadSeries}
        title={`Download ${title.name}`}
        scrollable
        onClose={() => setDownloadSheetOpen(false)}
      >
        {downloadSheetOpen && canDownloadSeries ? (
          <SeriesDownloadSheet
            title={title}
            seasonOptions={seasonOptions}
            initialSeason={season}
            canDownloadServer={canDownload}
            busy={queueingDownload}
            onDownloadServer={(items) => void downloadServerBatch(items)}
          />
        ) : null}
      </BottomSheet>
      <BottomSheet
        open={manageDownloadsOpen && titleDownloads.length > 0}
        title="Downloads"
        scrollable
        onClose={() => setManageDownloadsOpen(false)}
      >
        {manageDownloadsOpen && titleDownloads.length > 0 ? (
          <TitleDownloadsSheet
            downloads={titleDownloads}
            canDownloadMore={canDownloadSeries}
            onPause={(key) => {
              void pauseDownload(key).catch(() =>
                setDownloadMessage('Could not pause the download.'),
              )
            }}
            onResume={(item) => {
              void resumeDownload(item).catch((error) => {
                setDownloadMessage(
                  error instanceof Error ? error.message : 'Could not resume the download.',
                )
              })
            }}
            onCancel={(key) => {
              void cancelDownload(key).catch(() =>
                setDownloadMessage('Could not remove the download.'),
              )
            }}
            onDownloadMore={() => {
              setManageDownloadsOpen(false)
              setDownloadSheetOpen(true)
            }}
          />
        ) : null}
      </BottomSheet>
      <TitleContextMenu target={contextTarget} onClose={() => setContextTarget(null)} />
      <BottomSheet
        open={Boolean(selectedPerson)}
        title={personDetails?.name ?? selectedPerson?.name ?? ''}
        scrollable
        onClose={() => setSelectedPerson(null)}
      >
        {selectedPerson ? (
          <PersonDetailSheet
            person={selectedPerson}
            details={personDetails}
            loading={personLoading}
            bioExpanded={personBioExpanded}
            onToggleBio={() => setPersonBioExpanded((value) => !value)}
            matches={personMatches}
            credits={personCredits}
            online={online}
            onMore={(item) => {
              if (item.source === 'online' && !getTitle(item.id)) registerOnlineTitle(item)
              setSelectedPerson(null)
              setContextTarget({ title: item })
            }}
            onOpenTitle={(item) => {
              setSelectedPerson(null)
              if (item.source === 'online' && !getTitle(item.id)) registerOnlineTitle(item)
              navigation.push('Title', { id: item.id })
            }}
          />
        ) : null}
      </BottomSheet>
      {viewer ? (
        <ArtworkViewer
          titleId={title.id}
          selection={viewer}
          ratios={artworkQuery.data?.ratios}
          available={viewer.kind === 'Posters' ? posters : backdrops}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </View>
  )
}

function formatPersonDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  const year = Number(match[1])
  const month = RELEASE_MONTHS[Number(match[2]) - 1]
  const day = Number(match[3])
  return month && day > 0 ? `${month} ${day}, ${year}` : value
}

function FollowButton({ id, name }: { id: number; name: string }) {
  const { following, toggle } = useFollow(id, name)
  return <SecondaryButton label={following ? 'Unfollow' : 'Follow'} onPress={toggle} />
}

function PersonDetailSheet({
  person,
  details,
  loading,
  bioExpanded,
  onToggleBio,
  matches,
  credits,
  online,
  onOpenTitle,
  onMore,
}: {
  person: CastMember
  details: PersonDetails | null
  loading: boolean
  bioExpanded: boolean
  onToggleBio: () => void
  matches: Title[]
  credits: Array<{ title: Title; role: string; popularity: number; inLibrary: boolean }>
  online: boolean
  onOpenTitle: (item: Title) => void
  onMore: (item: Title) => void
}) {
  const colors = useColors()
  const { watchStatusFor } = useApp()
  const renderWatchPill = (titleId: string) => {
    const status = watchStatusFor(titleId)
    if (!status) return null
    const option = watchStatusOption(status)
    return (
      <View
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 8,
          paddingVertical: 4,
        }}
        style={{ background: colors.tonal, cornerRadius: 999 }}
      >
        <Icon source={option.icon} size={11} color={colors.ink} />
        <Text weight="bold" fontSize={10.5} color={colors.ink} numberOfLines={1}>
          {option.label}
        </Text>
      </View>
    )
  }
  const personId = person.id ?? details?.id
  const profile = details?.profilePath ?? person.profile
  const initials = person.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)
  const bio = details?.biography ?? ''
  const longBio = bio.length > 220
  const metaLines = [
    person.character ? `As ${person.character}` : '',
    details?.knownFor ? details.knownFor : '',
    details?.birthday
      ? `Born ${formatPersonDate(details.birthday)}${details.placeOfBirth ? ` · ${details.placeOfBirth}` : ''}`
      : (details?.placeOfBirth ?? ''),
  ].filter(Boolean)

  return (
    <View layout={{ paddingHorizontal: 8, gap: 16 }}>
      <View layout={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <View
          layout={{
            width: 72,
            height: 104,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          style={{ background: colors.surface, cornerRadius: 12 }}
        >
          {profile ? (
            <ArtworkImage
              url={posterUrl(profile, 'w185')}
              recyclingKey={`person:${details?.id ?? person.name}:${profile}`}
              fallback={
                <Text weight="black" fontSize={22} color={colors.muted}>
                  {initials || '?'}
                </Text>
              }
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>
              {initials || '?'}
            </Text>
          )}
        </View>
        <View layout={{ flex: 1, gap: 4 }}>
          {metaLines.map((line, index) => (
            <Text
              key={`${index}-${line}`}
              weight={index === 0 && person.character ? 'bold' : 'regular'}
              fontSize={index === 0 ? 14 : 12.5}
              lineHeight={18}
              color={index === 0 ? colors.ink : colors.muted}
            >
              {line}
            </Text>
          ))}
          {!metaLines.length && !loading ? (
            <Text weight="regular" fontSize={13} color={colors.muted}>
              Cast & crew details
            </Text>
          ) : null}
        </View>
      </View>

      {personId ? <FollowButton id={personId} name={person.name} /> : null}
      {loading && !details ? (
        <View layout={{ gap: 8 }}>
          <SkeletonBlock width="100%" height={13} radius={4} />
          <SkeletonBlock width="92%" height={13} radius={4} />
          <SkeletonBlock width="68%" height={13} radius={4} />
        </View>
      ) : bio ? (
        <View layout={{ gap: 4 }}>
          <Text
            weight="regular"
            fontSize={13}
            lineHeight={20}
            numberOfLines={bioExpanded ? 0 : 4}
            color={alphaColor(colors.ink, 0.84)}
          >
            {bio}
          </Text>
          {longBio ? (
            <Pressable
              onPress={onToggleBio}
              haptic="selection"
              layout={{ alignSelf: 'flex-start', paddingVertical: 4 }}
            >
              <Text weight="bold" fontSize={12.5} color={colors.brand}>
                {bioExpanded ? 'Less' : 'Read more'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : !online && !matches.length ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          Connect to the internet to load biography and full filmography from TMDB.
        </Text>
      ) : null}

      {matches.length > 0 ? (
        <View layout={{ gap: 8 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>
            In your library
          </Text>
          <SettingsGroup>
            {matches.slice(0, 8).map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onOpenTitle(item)}
                haptic="light"
                layout={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  minHeight: 68,
                }}
                style={{ background: colors.elevated, cornerRadius: metrics.rowRadius }}
              >
                <Poster title={item} width={40} aspectRatio={2 / 3} radius={8} />
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
                    {[
                      item.year ? String(item.year) : '',
                      item.kind === 'series' ? 'TV Show' : 'Movie',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {renderWatchPill(item.id)}
                <Icon source={chevronRight} size={18} color={colors.muted} />
              </Pressable>
            ))}
          </SettingsGroup>
        </View>
      ) : null}

      {credits.length > 0 ? (
        <View layout={{ gap: 8 }}>
          <Text weight="bold" fontSize={13} color={colors.muted}>
            Known for
          </Text>
          <SettingsGroup>
            {credits.slice(0, 14).map((credit) => {
              const interactive = online || credit.inLibrary
              const subtitle = [
                credit.title.year ? String(credit.title.year) : '',
                credit.title.kind === 'series' ? 'TV Show' : 'Movie',
                credit.role ? credit.role : '',
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <Pressable
                  key={credit.title.id}
                  onPress={interactive ? () => onOpenTitle(credit.title) : undefined}
                  onLongPress={interactive ? () => onMore(credit.title) : undefined}
                  disabled={!interactive}
                  haptic="light"
                  layout={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    minHeight: 68,
                  }}
                  style={{
                    background: colors.elevated,
                    cornerRadius: metrics.rowRadius,
                    opacity: interactive ? 1 : 0.72,
                  }}
                >
                  <Poster title={credit.title} width={40} aspectRatio={2 / 3} radius={8} />
                  <View layout={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>
                      {credit.title.name}
                    </Text>
                    <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  </View>
                  {renderWatchPill(credit.title.id)}
                  {interactive ? (
                    <Icon source={chevronRight} size={18} color={colors.muted} />
                  ) : null}
                </Pressable>
              )
            })}
          </SettingsGroup>
        </View>
      ) : !loading && matches.length === 0 && !bio ? (
        <Text weight="regular" fontSize={13} color={colors.muted}>
          No additional filmography details found for this person.
        </Text>
      ) : null}
    </View>
  )
}

function WatchlistPill({
  status,
  mood,
  onPress,
}: {
  status: WatchStatus | null
  mood: WatchMood | null
  onPress: () => void
}) {
  const colors = useColors()
  const option = status ? watchStatusOption(status) : null
  const moodOption = mood ? watchMoodOption(mood) : null

  // Desktop joins this to the Play and Trailer buttons, where a second white button would compete with Play.
  if (desktop)
    return (
      <View layout={{ flexDirection: 'row', gap: 4 }}>
        <Button
          joined
          size="large"
          variant="tonal"
          icon={option?.icon ?? bookmarkIcon}
          label={option?.label ?? 'Add to Watchlist'}
          onPress={onPress}
        />
        {moodOption ? (
          <CircleButton
            joined
            size={44}
            iconSize={18}
            icon={moodOption.icon}
            background={colors.tonal}
            onPress={onPress}
          />
        ) : null}
      </View>
    )

  if (!option) {
    return (
      <Pressable
        onPress={onPress}
        haptic="light"
        pressScale={0.97}
        layout={{
          minHeight: 46,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: metrics.gutter,
        }}
        style={{ background: colors.tonal, cornerRadius: 999 }}
      >
        <Icon source={bookmarkIcon} size={17} color={colors.ink} />
        <Text weight="bold" fontSize={14.5} color={colors.ink} numberOfLines={1}>
          Add to Watchlist
        </Text>
      </Pressable>
    )
  }

  if (!moodOption) {
    return (
      <Pressable
        onPress={onPress}
        haptic="light"
        pressScale={0.97}
        layout={{
          minHeight: 46,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: metrics.gutter,
        }}
        style={{ background: colors.brand, cornerRadius: 999 }}
      >
        <Icon source={option.icon} size={17} color={colors.onBrand} />
        <Text weight="bold" fontSize={14.5} color={colors.onBrand} numberOfLines={1}>
          {option.label}
        </Text>
      </Pressable>
    )
  }

  return (
    <Pressable
      onPress={onPress}
      haptic="light"
      pressScale={0.97}
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        overflow: 'hidden',
      }}
      style={{ cornerRadius: 999 }}
    >
      <View
        layout={{
          minHeight: 46,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingLeft: 18,
          paddingRight: 14,
        }}
        style={{ background: colors.brand, cornerRadius: 8 }}
      >
        <Icon source={option.icon} size={17} color={colors.onBrand} />
        <Text weight="bold" fontSize={14.5} color={colors.onBrand} numberOfLines={1}>
          {option.label}
        </Text>
      </View>
      <View
        layout={{
          minHeight: 46,
          alignItems: 'center',
          justifyContent: 'center',
          paddingLeft: 12,
          paddingRight: 16,
        }}
        style={{ background: colors.tonal, cornerRadius: 8 }}
      >
        <Icon source={moodOption.icon} size={18} color={colors.ink} />
      </View>
    </Pressable>
  )
}

function TitleDownloadCard({
  kind,
  downloads,
  movieDownload,
  onPause,
  onResume,
  onCancel,
  onManage,
}: {
  kind: 'movie' | 'series'
  downloads: OfflineDownload[]
  movieDownload?: OfflineDownload
  onPause: (key: string) => void
  onResume: (item: OfflineDownload) => void
  onCancel: (key: string) => void
  onManage: () => void
}) {
  const colors = useColors()
  const active = downloads.filter(
    (item) => item.status === 'queued' || item.status === 'downloading',
  )
  const paused = downloads.filter((item) => item.status === 'paused')
  const completed = downloads.filter((item) => item.status === 'completed' && Boolean(item.uri))
  const failed = downloads.filter((item) => item.status === 'failed')

  if (kind === 'movie' && movieDownload) {
    const percent = downloadPercent(movieDownload)
    const isDownloading = movieDownload.status === 'downloading'
    const isQueued = movieDownload.status === 'queued'
    const isPaused = movieDownload.status === 'paused'
    const isCompleted = movieDownload.status === 'completed' && Boolean(movieDownload.uri)
    const isFailed = movieDownload.status === 'failed'
    const statusLabel = isDownloading
      ? percent > 0
        ? `Downloading · ${percent}%`
        : 'Downloading…'
      : isPaused
        ? percent > 0
          ? `Paused · ${percent}%`
          : 'Paused'
        : isQueued
          ? 'Download queued'
          : isCompleted
            ? 'Available offline'
            : movieDownload.error || 'Download failed'

    return (
      <View
        layout={{ gap: 10, padding: 14 }}
        style={{ background: colors.surface, cornerRadius: 18 }}
      >
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}
            style={{
              background: isFailed ? alphaColor(colors.danger, 0.16) : colors.elevated,
              cornerRadius: 999,
            }}
          >
            <Icon
              source={isCompleted ? checkIcon : isPaused ? pauseIcon : downloadIcon}
              size={18}
              color={isFailed ? colors.danger : isCompleted ? colors.brand : colors.ink}
            />
          </View>
          <View layout={{ flex: 1, gap: 2 }}>
            <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>
              {statusLabel}
            </Text>
            <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
              {movieDownload.name}
            </Text>
          </View>
          <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {isDownloading || isQueued || isPaused ? (
              <Pressable
                onPress={() => (isPaused ? onResume(movieDownload) : onPause(movieDownload.key))}
                haptic="light"
                pressScale={0.94}
                layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
                style={{ background: colors.tonal, cornerRadius: 999 }}
              >
                <Icon source={isPaused ? playIcon : pauseIcon} size={16} color={colors.ink} />
              </Pressable>
            ) : null}
            {isPaused || isCompleted ? null : null}
            <Pressable
              onPress={() => onCancel(movieDownload.key)}
              haptic="medium"
              pressScale={0.94}
              layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.tonal, cornerRadius: 999 }}
            >
              <Icon
                source={isCompleted || isFailed ? trashIcon : closeIcon}
                size={16}
                color={colors.danger}
              />
            </Pressable>
          </View>
        </View>
        {isDownloading || isQueued || isPaused ? (
          <View
            layout={{ height: 4, overflow: 'hidden' }}
            style={{ background: colors.elevated, cornerRadius: 999 }}
          >
            <View
              layout={{ height: 4, width: `${Math.max(4, percent)}%` }}
              style={{ background: isPaused ? colors.muted : colors.brand, cornerRadius: 999 }}
            />
          </View>
        ) : null}
      </View>
    )
  }

  const pending = [...active, ...paused]
  const avgPercent =
    pending.length > 0
      ? Math.round(pending.reduce((sum, item) => sum + downloadPercent(item), 0) / pending.length)
      : 100
  const headline =
    active.length > 0
      ? `Downloading ${active.length} ${active.length === 1 ? 'episode' : 'episodes'} · ${avgPercent}%`
      : paused.length > 0
        ? `Paused · ${paused.length} ${paused.length === 1 ? 'episode' : 'episodes'} (${avgPercent}%)`
        : completed.length > 0
          ? `${completed.length} ${completed.length === 1 ? 'episode' : 'episodes'} offline`
          : `${failed.length} ${failed.length === 1 ? 'download' : 'downloads'} failed`

  return (
    <View
      layout={{ gap: 10, padding: 14 }}
      style={{ background: colors.surface, cornerRadius: 18 }}
    >
      <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          layout={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}
          style={{ background: colors.elevated, cornerRadius: 999 }}
        >
          <Icon
            source={active.length > 0 ? downloadIcon : paused.length > 0 ? pauseIcon : checkIcon}
            size={18}
            color={completed.length > 0 && pending.length === 0 ? colors.brand : colors.ink}
          />
        </View>
        <View layout={{ flex: 1, gap: 2 }}>
          <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>
            {headline}
          </Text>
          <Text weight="regular" fontSize={12} color={colors.muted} numberOfLines={1}>
            {completed.length > 0 && pending.length > 0
              ? `${completed.length} ready offline`
              : 'Tap Manage to edit or cancel'}
          </Text>
        </View>
        <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {active.length > 0 ? (
            <Pressable
              onPress={() => {
                for (const item of active) onPause(item.key)
              }}
              haptic="light"
              pressScale={0.94}
              layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.tonal, cornerRadius: 999 }}
            >
              <Icon source={pauseIcon} size={16} color={colors.ink} />
            </Pressable>
          ) : paused.length > 0 ? (
            <Pressable
              onPress={() => {
                for (const item of paused) onResume(item)
              }}
              haptic="light"
              pressScale={0.94}
              layout={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
              style={{ background: colors.tonal, cornerRadius: 999 }}
            >
              <Icon source={playIcon} size={16} color={colors.ink} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={onManage}
            haptic="light"
            pressScale={0.95}
            layout={{
              height: 36,
              paddingHorizontal: 14,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            style={{ background: colors.tonal, cornerRadius: 999 }}
          >
            <Text weight="bold" fontSize={12.5} color={colors.ink}>
              Manage
            </Text>
          </Pressable>
        </View>
      </View>
      {pending.length > 0 ? (
        <View
          layout={{ height: 4, overflow: 'hidden' }}
          style={{ background: colors.elevated, cornerRadius: 999 }}
        >
          <View
            layout={{ height: 4, width: `${Math.max(4, avgPercent)}%` }}
            style={{
              background: active.length > 0 ? colors.brand : colors.muted,
              cornerRadius: 999,
            }}
          />
        </View>
      ) : null}
    </View>
  )
}

function TitleDownloadsSheet({
  downloads,
  canDownloadMore,
  onPause,
  onResume,
  onCancel,
  onDownloadMore,
}: {
  downloads: OfflineDownload[]
  canDownloadMore: boolean
  onPause: (key: string) => void
  onResume: (item: OfflineDownload) => void
  onCancel: (key: string) => void
  onDownloadMore: () => void
}) {
  const colors = useColors()
  return (
    <View layout={{ paddingHorizontal: 8, gap: 12, paddingBottom: 8 }}>
      <SettingsGroup>
        {downloads.map((item) => {
          const percent = downloadPercent(item)
          const isActive = item.status === 'downloading' || item.status === 'queued'
          const isPaused = item.status === 'paused'
          const isCompleted = item.status === 'completed' && Boolean(item.uri)
          const statusText =
            item.error ||
            (item.status === 'downloading'
              ? percent > 0
                ? `Downloading · ${percent}%`
                : 'Downloading…'
              : isPaused
                ? percent > 0
                  ? `Paused · ${percent}%`
                  : 'Paused'
                : item.status === 'queued'
                  ? 'Queued'
                  : 'Available offline')
          return (
            <View
              key={item.key}
              layout={{ gap: 8, paddingHorizontal: 14, paddingVertical: 12 }}
              style={{ background: colors.elevated, cornerRadius: metrics.rowRadius }}
            >
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View layout={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" fontSize={14} color={colors.ink} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text
                    weight="regular"
                    fontSize={12}
                    color={item.error ? colors.danger : colors.muted}
                    numberOfLines={1}
                  >
                    {statusText}
                  </Text>
                </View>
                <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {isActive || isPaused ? (
                    <Pressable
                      onPress={() => (isPaused ? onResume(item) : onPause(item.key))}
                      haptic="light"
                      pressScale={0.94}
                      layout={{
                        width: 34,
                        height: 34,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      style={{ background: colors.tonal, cornerRadius: 999 }}
                    >
                      <Icon source={isPaused ? playIcon : pauseIcon} size={15} color={colors.ink} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => onCancel(item.key)}
                    haptic="medium"
                    pressScale={0.94}
                    layout={{
                      width: 34,
                      height: 34,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    style={{ background: colors.tonal, cornerRadius: 999 }}
                  >
                    <Icon
                      source={isCompleted || item.status === 'failed' ? trashIcon : closeIcon}
                      size={15}
                      color={colors.danger}
                    />
                  </Pressable>
                </View>
              </View>
              {isActive || isPaused ? (
                <View
                  layout={{ height: 4, overflow: 'hidden' }}
                  style={{ background: colors.surface, cornerRadius: 999 }}
                >
                  <View
                    layout={{ height: 4, width: `${Math.max(4, percent)}%` }}
                    style={{
                      background: isPaused ? colors.muted : colors.brand,
                      cornerRadius: 999,
                    }}
                  />
                </View>
              ) : null}
            </View>
          )
        })}
      </SettingsGroup>
      {canDownloadMore ? (
        <ActionBar>
          <SecondaryButton
            label="Download more episodes"
            icon={downloadIcon}
            onPress={onDownloadMore}
          />
        </ActionBar>
      ) : null}
    </View>
  )
}

const STAR_SIZE = 18

function StarRating({ rating }: { rating: number }) {
  const colors = useColors()
  const score = Math.max(0, Math.min(5, rating / 2))
  const totalWidth = STAR_SIZE * 5
  return (
    <View layout={{ width: totalWidth, height: STAR_SIZE, overflow: 'hidden' }}>
      <View layout={{ flexDirection: 'row' }}>
        {[0, 1, 2, 3, 4].map((index) => (
          <Icon
            key={index}
            source={starIcon}
            size={STAR_SIZE}
            color={alphaColor(colors.ink, 0.22)}
          />
        ))}
      </View>
      <View
        layout={{
          position: 'absolute',
          top: 0,
          left: 0,
          bottom: 0,
          width: (score / 5) * totalWidth,
          overflow: 'hidden',
        }}
      >
        <View layout={{ width: totalWidth, flexDirection: 'row' }}>
          {[0, 1, 2, 3, 4].map((index) => (
            <Icon key={index} source={starIcon} size={STAR_SIZE} color={colors.ink} />
          ))}
        </View>
      </View>
    </View>
  )
}

function useHorizontalScrollGuard(onHorizontalScroll: () => void) {
  const onHorizontalScrollRef = useRef(onHorizontalScroll)
  onHorizontalScrollRef.current = onHorizontalScroll

  const guardGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      const t = recognizer.translation(view)
      const v = recognizer.velocity(view)
      if (Math.abs(t.x) > Math.abs(t.y) || Math.abs(v.x) > Math.abs(v.y)) {
        onHorizontalScrollRef.current()
      }
      return false
    }
    return [pan]
  }, [])

  useEffect(
    () => () => {
      for (const gesture of guardGestures) gesture.dispose()
    },
    [guardGestures],
  )

  return guardGestures
}

function uniquePaths(paths: (string | undefined)[]) {
  return [...new Set(paths.filter((path): path is string => Boolean(path)))]
}

type ArtworkSelection = { kind: 'Posters' | 'Backdrops'; path: string }
type ArtworkCells = { thumbnail: { url: string; width: number; onPress: () => void } }

const artworkRenderers: ListRenderers<ArtworkCells> = {
  thumbnail: ({ item: { data } }) => (
    <View layout={{ paddingRight: GRID_GAP }}>
      <Pressable
        onPress={data.onPress}
        layout={{ width: data.width, height: 144, overflow: 'hidden' }}
        style={{ cornerRadius: 10 }}
      >
        <ArtworkImage url={data.url} recyclingKey={data.url} />
      </Pressable>
    </View>
  ),
}

function ArtworkRow({
  kind,
  paths,
  onOpen,
  onHorizontalScroll,
}: {
  kind: ArtworkSelection['kind']
  paths: string[]
  onOpen: (value: ArtworkSelection) => void
  onHorizontalScroll: () => void
}) {
  const colors = useColors()
  const guardGestures = useHorizontalScrollGuard(onHorizontalScroll)
  const [source] = useState(
    () =>
      new ListDataSource<ArtworkCells>({
        isContentEqualByType: { thumbnail: (a, b) => a.data.url === b.data.url },
      }),
  )
  const width = kind === 'Posters' ? 96 : 256
  useEffect(() => {
    source.replaceData(
      paths.map((path) => ({
        key: path,
        type: 'thumbnail' as const,
        data: {
          url: posterUrl(path, kind === 'Posters' ? 'w342' : 'w780'),
          width,
          onPress: () => onOpen({ kind, path }),
        },
      })),
    )
  }, [source, kind, paths, width, onOpen])
  useEffect(() => () => source.release(), [source])
  return (
    <View layout={{ gap: 12 }}>
      <View
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: pageGutter,
        }}
      >
        <Text weight="bold" fontSize={18} color={colors.ink}>
          {kind}
        </Text>
        <Text weight="medium" fontSize={12} color={colors.muted}>
          {String(paths.length)}
        </Text>
      </View>
      <View gestureRecognizers={guardGestures}>
        <List
          horizontal
          layout={{ height: 144, flex: 0 }}
          estimatedItemSize={width + GRID_GAP}
          dataSource={source}
          renderers={artworkRenderers}
          contentPadding={desktop ? desktopRailPadding : railPadding}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </View>
  )
}

function FullscreenArtwork({
  url,
  preview,
  ratio,
}: {
  url: string
  preview: string
  ratio: number
}) {
  const { width, height } = useViewSize()
  const full = useDecodedArtwork(url)
  const thumbnail = useDecodedArtwork(preview !== url && !full.image ? preview : undefined)
  const image = full.image ?? thumbnail.image
  const failed = full.failed && (preview === url || thumbnail.failed)
  return (
    <View layout={{ ...fill, justifyContent: 'center', alignItems: 'center' }}>
      {image ? (
        <Image image={image} resizeMode="contain" layout={fill} />
      ) : failed ? (
        <Text fontSize={15}>
          Image unavailable
        </Text>
      ) : (
        <ShimmerBlock {...artworkSize(width, height, ratio)} radius={0} />
      )}
    </View>
  )
}

function ArtworkViewer({
  titleId,
  selection,
  ratios,
  available,
  onClose,
}: {
  titleId: string
  selection: ArtworkSelection
  ratios?: Record<string, number>
  available: string[]
  onClose: () => void
}) {
  const colors = useColors()
  const { kind } = selection
  const { artwork } = useLabs()
  const preferred = artwork?.[titleId] ?? {}
  const field = kind === 'Posters' ? 'posterPath' : 'backdropPath'
  const [path, setPath] = useState(selection.path)
  const insets = useSafeAreaInsets()
  // Gallery metadata can arrive after the first thumbnail was opened.
  const paths = available.includes(path) ? available : [path, ...available]
  const index = paths.indexOf(path)
  const { gestures, contentRef } = useTabSwipe({ tabs: paths, value: path, onChange: setPath })
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const viewerGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => closeRef.current()
    return [tap, ...gestures]
  }, [gestures])
  useEffect(() => () => viewerGestures[0]?.dispose(), [viewerGestures])
  const preview = posterUrl(path, kind === 'Posters' ? 'w342' : 'w780')
  const url = kind === 'Posters' ? posterUrl(path, 'w780') : backdropUrl(path)
  return (
    <View layout={fill} style={{ background: colors.backdrop }}>
      <View layout={fill} gestureRecognizers={viewerGestures}>
        <View ref={contentRef} layout={fill}>
          <FullscreenArtwork
            key={url}
            url={url}
            preview={preview}
            ratio={galleryRatio(kind, ratios?.[path])}
          />
        </View>
      </View>
      <View layout={{ position: 'absolute', top: insets.top + 12, left: insets.left + 16 }}>
        <SecondaryButton
          outlined={false}
          label={
            preferred[field] === path
              ? 'Restore default'
              : kind === 'Posters'
                ? 'Set poster'
                : 'Set backdrop'
          }
          onPress={() => updateLabs({ artwork: toggleArtwork(artwork, titleId, field, path) })}
        />
      </View>
      <View layout={{ position: 'absolute', top: insets.top + 12, right: insets.right + 16 }}>
        <CircleButton icon={closeIcon} onPress={onClose} />
      </View>
      <View
        layout={{
          position: 'absolute',
          bottom: insets.bottom + 14,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 4,
        }}
        style={{ background: colors.elevated, cornerRadius: 32 }}
      >
        {paths.length > 1 ? (
          <CircleButton
            icon={chevronLeft}
            disabled={index === 0}
            onPress={() => setPath(paths[index - 1] ?? path)}
          />
        ) : null}
        <Text
          weight="medium"
          fontSize={14}
          color={colors.ink}
        >{`${kind}  ${index + 1} / ${paths.length}`}</Text>
        {paths.length > 1 ? (
          <CircleButton
            icon={chevronRight}
            disabled={index === paths.length - 1}
            onPress={() => setPath(paths[index + 1] ?? path)}
          />
        ) : null}
      </View>
    </View>
  )
}

type CastMember = { id?: number; name: string; character: string; profile: string | null }
type CastCellTypes = {
  person: { member: CastMember; onPress: () => void }
}

const castRenderers: ListRenderers<CastCellTypes> = {
  person: ({ item }) => <CastCard member={item.data.member} onPress={item.data.onPress} />,
}

function createCastDataSource() {
  return new ListDataSource<CastCellTypes>({
    isContentEqualByType: {
      person: (a, b) =>
        a.data.member.name === b.data.member.name &&
        a.data.member.character === b.data.member.character &&
        a.data.member.profile === b.data.member.profile,
    },
  })
}

function CastCard({ member, onPress }: { member: CastMember; onPress: () => void }) {
  const colors = useColors()
  const initials = member.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2)

  return (
    <View layout={{ paddingRight: GRID_GAP }}>
      <Pressable onPress={onPress} pressScale={0.96} layout={{ width: 100, gap: 6 }}>
        <View
          layout={{
            width: 100,
            height: 150,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 0.5,
          }}
          style={{
            background: alphaColor(colors.ink, 0.14),
            borderColor: alphaColor(colors.ink, 0.18),
            cornerRadius: 12,
          }}
        >
          {member.profile ? (
            <ArtworkImage
              url={posterUrl(member.profile, 'w185')}
              recyclingKey={`cast:${member.name}:${member.profile}`}
              fallback={
                <Text weight="black" fontSize={22} color={colors.muted}>
                  {initials || '?'}
                </Text>
              }
            />
          ) : (
            <Text weight="black" fontSize={22} color={colors.muted}>
              {initials || '?'}
            </Text>
          )}
        </View>
        <View layout={{ gap: 2 }}>
          <Text weight="bold" fontSize={12.5} lineHeight={16} numberOfLines={2} color={colors.ink}>
            {member.name}
          </Text>
          {member.character ? (
            <Text
              weight="regular"
              fontSize={11}
              lineHeight={14}
              numberOfLines={1}
              color={colors.muted}
            >
              {member.character}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  )
}

function CastRow({
  people,
  onSelect,
  onHorizontalScroll,
}: {
  people: CastMember[]
  onSelect: (person: CastMember) => void
  onHorizontalScroll: () => void
}) {
  const colors = useColors()
  const [source] = useState(createCastDataSource)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const guardGestures = useHorizontalScrollGuard(onHorizontalScroll)

  const items = useMemo<ListItem<CastCellTypes>[]>(
    () =>
      people.slice(0, 16).map((member, index) => ({
        key: `${member.name}-${index}`,
        type: 'person',
        data: {
          member,
          onPress: () => onSelectRef.current(member),
        },
      })),
    [people],
  )

  useEffect(() => {
    source.replaceData(items)
  }, [items, source])

  useEffect(() => () => source.release(), [source])

  return (
    <View layout={{ gap: 12 }}>
      <View
        layout={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: pageGutter,
        }}
      >
        <Text weight="bold" fontSize={18} color={colors.ink}>
          Cast & Crew
        </Text>
        <Text weight="medium" fontSize={12} color={colors.muted}>{`${people.length}`}</Text>
      </View>
      <View gestureRecognizers={guardGestures}>
        <List
          horizontal
          layout={{ height: 214, flex: 0 }}
          estimatedItemSize={100 + GRID_GAP}
          dataSource={source}
          renderers={castRenderers}
          contentPadding={desktop ? desktopRailPadding : railPadding}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </View>
  )
}

const RELEASE_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

function formatReleaseDate(releaseDate?: string, year?: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(releaseDate ?? '')
  if (match) {
    const parsedYear = Number(match[1])
    const month = RELEASE_MONTHS[Number(match[2]) - 1]
    const day = Number(match[3])
    if (month && day > 0) return `${month} ${day}, ${parsedYear}`
  }
  return year && year > 0 ? String(year) : ''
}

function OverviewBlock({
  overview,
  expanded,
  overflows,
  onOverflowsChange,
  onToggle,
  align = 'center',
}: {
  overview: string
  expanded: boolean
  overflows: boolean
  onOverflowsChange: (next: boolean) => void
  onToggle: () => void
  align?: 'center' | 'start'
}) {
  const colors = useColors()
  const startAligned = align === 'start'
  const clampedRef = useRef<ViewRef>(null)
  const fullRef = useRef<ViewRef>(null)

  useLayoutEffect(() => {
    if (!overview) {
      if (overflows) onOverflowsChange(false)
      return
    }
    let live = true
    let raf: number | null = null
    const measure = (attempt: number) => {
      if (!live) return
      const clamped = clampedRef.current?.getFrame()
      const full = fullRef.current?.getFrame()
      if (clamped && full && clamped.width > 0 && clamped.height > 0 && full.height > 0) {
        if (!expanded) {
          const next = full.height > clamped.height + 1
          if (next !== overflows) onOverflowsChange(next)
        }
        return
      }
      if (attempt < 8) raf = requestAnimationFrame(() => measure(attempt + 1))
    }
    measure(0)
    return () => {
      live = false
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [overview, expanded, overflows, onOverflowsChange])

  return (
    <View layout={{ gap: 8, width: '100%', alignItems: startAligned ? 'flex-start' : 'stretch' }}>
      <View layout={{ width: '100%' }}>
        <View ref={clampedRef}>
          <Text
            weight="regular"
            fontSize={14}
            lineHeight={22}
            textAlign={startAligned ? 'start' : 'center'}
            numberOfLines={expanded ? 0 : 4}
            color={alphaColor(colors.ink, 0.82)}
          >
            {overview || 'No synopsis is available.'}
          </Text>
        </View>
        {overview ? (
          <View
            ref={fullRef}
            isUserInteractionEnabled={false}
            layout={{ position: 'absolute', top: 0, left: 0, right: 0 }}
            style={{ opacity: 0 }}
          >
            <Text
              weight="regular"
              fontSize={14}
              lineHeight={22}
              textAlign={startAligned ? 'start' : 'center'}
              numberOfLines={0}
              color={alphaColor(colors.ink, 0.82)}
            >
              {overview}
            </Text>
          </View>
        ) : null}
      </View>
      {overflows ? (
        <Pressable
          onPress={onToggle}
          enforceMinSize={!startAligned}
          layout={{
            alignSelf: startAligned ? 'flex-start' : 'center',
            minHeight: startAligned ? 28 : 44,
            justifyContent: 'center',
            paddingHorizontal: startAligned ? 0 : 12,
          }}
        >
          <Text weight="bold" fontSize={13} color={colors.brand}>
            {expanded ? 'Less Details' : 'More Details'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function SeriesDownloadSheet({
  title,
  seasonOptions,
  initialSeason,
  canDownloadServer,
  busy,
  onDownloadServer,
}: {
  title: Title
  seasonOptions: SeasonInfo[]
  initialSeason: number
  canDownloadServer: boolean
  busy: boolean
  onDownloadServer: (
    items: Array<{ fileId: number; label: string; season: number; episode: number }>,
  ) => void
}) {
  const colors = useColors()
  const protect = useLabEnabled('spoilers')
  const { isEpisodeWatched } = usePlaybackProgress()
  const seasons = seasonOptions.length
    ? seasonOptions
    : [{ number: initialSeason, episodes: 0, year: title.year }]
  const [dlSeason, setDlSeason] = useState(initialSeason)
  const [pickedIds, setPickedIds] = useState<string[]>([])

  useEffect(() => {
    setDlSeason(initialSeason)
    setPickedIds([])
  }, [initialSeason])

  const seasonEpisodes = useMemo(() => episodesFor(title, dlSeason), [title, dlSeason])
  const targets = useMemo(
    () => (canDownloadServer ? seasonEpisodes.filter((ep) => typeof ep.fileId === 'number') : []),
    [canDownloadServer, seasonEpisodes],
  )

  const toggleEpisode = (id: string) => {
    triggerHaptic('selection')
    setPickedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  const startDownload = (chosen: typeof targets) => {
    if (!chosen.length || busy) return
    onDownloadServer(
      chosen
        .filter((ep): ep is typeof ep & { fileId: number } => typeof ep.fileId === 'number')
        .map((ep) => ({
          fileId: ep.fileId,
          label: `${title.name} · S${ep.season} E${ep.episode}${protect ? '' : ' · ' + ep.name}`,
          season: ep.season,
          episode: ep.episode,
        })),
    )
  }

  const selectedTargets = targets.filter((ep) => pickedIds.includes(ep.id))
  const allSelected = targets.length > 0 && selectedTargets.length === targets.length

  return (
    <View layout={{ paddingHorizontal: 8, gap: 14, paddingBottom: 8 }}>
      {seasons.length > 1 ? (
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {seasons.map((entry) => (
            <Chip
              key={entry.number}
              label={`Season ${entry.number}`}
              selected={entry.number === dlSeason}
              onPress={() => {
                setDlSeason(entry.number)
                setPickedIds([])
              }}
            />
          ))}
        </View>
      ) : null}

      {targets.length === 0 ? (
        <Notice message={`No downloadable episodes found for Season ${dlSeason}.`} />
      ) : (
        <>
          <ActionBar>
            <PrimaryButton
              label={busy ? 'Queueing…' : `Download Season ${dlSeason}`}
              icon={downloadIcon}
              disabled={busy}
              onPress={() => startDownload(targets)}
            />
          </ActionBar>

          <View
            layout={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 2,
            }}
          >
            <SettingsSectionLabel>{`Or choose episodes · Season ${dlSeason}`}</SettingsSectionLabel>
            <Pressable
              onPress={() => {
                triggerHaptic('selection')
                setPickedIds(allSelected ? [] : targets.map((ep) => ep.id))
              }}
              layout={{ paddingHorizontal: 8, paddingVertical: 6 }}
            >
              <Text weight="bold" fontSize={12.5} color={colors.brand}>
                {allSelected ? 'Clear' : 'Select all'}
              </Text>
            </Pressable>
          </View>

          <SettingsGroup>
            {targets.map((ep, index) => {
              const checked = pickedIds.includes(ep.id)
              return (
                <SettingsRow
                  key={ep.id}
                  title={
                    protect && !isEpisodeWatched(title.id, ep.season, ep.episode)
                      ? `Episode ${ep.episode}`
                      : `E${ep.episode} · ${ep.name}`
                  }
                  subtitle={ep.runtime ? `${ep.runtime} min` : undefined}
                  selected={checked}
                  onPress={() => toggleEpisode(ep.id)}
                  last={index === targets.length - 1}
                />
              )
            })}
          </SettingsGroup>

          {selectedTargets.length > 0 ? (
            <ActionBar>
              <PrimaryButton
                label={
                  busy
                    ? 'Queueing…'
                    : `Download ${selectedTargets.length} ${selectedTargets.length === 1 ? 'episode' : 'episodes'}`
                }
                icon={downloadIcon}
                disabled={busy}
                onPress={() => startDownload(selectedTargets)}
              />
            </ActionBar>
          ) : null}
        </>
      )}
    </View>
  )
}
