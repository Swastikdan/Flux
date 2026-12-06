import { Skeleton } from "heroui-native/skeleton";
import React from "react";
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { gridColumns, useAppLayout, useHeroLayout, usePageInset } from "@/shared/hooks/use-app-layout";
import { cn } from "@/shared/lib/cn";
import { control } from "@/shared/theme";
import { CanvasFade } from "@/shared/ui/canvas-fade";

/** A single shimmer block sized like the content it replaces. */
export function SkeletonBlock({
  className,
  style,
}: {
  className?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return <Skeleton className={cn("rounded-lg", className)} style={style} />;
}

/**
 * Poster card placeholder shared by every shelf and grid. Mirrors `Card`:
 * 2:3 artwork, then a 16px title line and a 15px subtitle line (gap-1.5).
 */
export function PosterCardSkeleton({
  width,
}: {
  width: number | `${number}%`;
}) {
  return (
    <View style={{ width }} className="gap-1.5">
      <SkeletonBlock className="w-full aspect-[2/3]" />
      <View>
        <View className="h-4 justify-center">
          <SkeletonBlock className="w-[78%] h-3 rounded-md" />
        </View>
        <View className="h-[15px] justify-center">
          <SkeletonBlock className="w-[36%] h-[10px] rounded-md" />
        </View>
      </View>
    </View>
  );
}

/**
 * A poster grid with the exact columns, card width and gaps of the real list
 * it stands in for (Library, Watchlist, online "See all", More Like This).
 */
export function PosterGridSkeleton({
  columns,
  cardWidth,
  columnGap = 12,
  rowGap = 12,
  rows = 3,
  className,
  style,
}: {
  columns: number;
  cardWidth: number;
  columnGap?: number;
  rowGap?: number;
  rows?: number;
  className?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View className={cn("overflow-hidden", className)} style={[{ gap: rowGap }, style]}>
      {Array.from({ length: rows }, (_, row) => (
        <View key={row} className="flex-row" style={{ gap: columnGap }}>
          {Array.from({ length: columns }, (_, card) => (
            <PosterCardSkeleton key={card} width={cardWidth} />
          ))}
        </View>
      ))}
    </View>
  );
}

/** One titled row of poster cards, laid out like `CatalogRow`. */
function PosterShelfSkeleton({ count = 3 }: { count?: number }) {
  return (
    <View className="mb-6 gap-1.5">
      <View className="mb-1 h-[21px] justify-center px-5">
        <SkeletonBlock className="w-[132px] h-4 rounded-md" />
      </View>
      <View className="flex-row gap-3 overflow-hidden px-5">
        {Array.from({ length: count }, (_, card) => (
          <PosterCardSkeleton key={card} width={150} />
        ))}
      </View>
    </View>
  );
}

/** The season-picker row on a series title page: the season label and
 * episode count on the left, the sort and season-actions circles on the right. */
export function SeasonPickerSkeleton() {
  return (
    <View className="min-h-11 w-full flex-row items-center justify-between gap-3">
      <View className="flex-row items-center gap-2">
        <SkeletonBlock className="w-[92px] h-[17px] rounded-md" />
        <SkeletonBlock className="w-7 h-[15px] rounded-md" />
        <SkeletonBlock className="w-4 h-4 rounded-md" />
      </View>
      <View className="flex-row items-center gap-2">
        <SkeletonBlock className="w-11 h-11 rounded-full" />
        <SkeletonBlock className="w-11 h-11 rounded-full" />
      </View>
    </View>
  );
}

/** Episode rows, laid out like `EpisodeCardView`: 148px still, then the
 * title, two overview lines and the "Episode N" label. */
export function EpisodeListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View className="gap-[18px] pt-3">
      {Array.from({ length: count }, (_, index) => (
        <View key={index} className="flex-row gap-[14px] px-2 py-3">
          <SkeletonBlock className="w-[148px] aspect-[16/9]" />
          <View className="flex-1 justify-center gap-1.5">
            <View className="h-[18px] justify-center">
              <SkeletonBlock className="w-[62%] h-3.5 rounded-md" />
            </View>
            <View>
              <View className="h-[18px] justify-center">
                <SkeletonBlock className="w-[94%] h-3 rounded-md" />
              </View>
              <View className="h-[18px] justify-center">
                <SkeletonBlock className="w-[70%] h-3 rounded-md" />
              </View>
            </View>
            <SkeletonBlock className="mt-1 w-[72px] h-[11px] rounded-md" />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Cast cards, laid out like `CastRow`: 18px heading, 96px portraits. */
export function CastRowSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View className="gap-3">
      <View className="h-[22px] justify-center">
        <SkeletonBlock className="w-[64px] h-[18px] rounded-md" />
      </View>
      <View className="flex-row gap-3.5 overflow-hidden">
        {Array.from({ length: count }, (_, index) => (
          <View key={index} className="w-24 gap-1.5">
            <SkeletonBlock className="w-full aspect-[2/3]" />
            <View className="h-4 justify-center">
              <SkeletonBlock className="w-[82%] h-3 rounded-md" />
            </View>
            <View className="h-[15px] justify-center">
              <SkeletonBlock className="w-[55%] h-[10px] rounded-md" />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * First paint for the online title hero. Mirrors `TitleHero`: the artwork is
 * edge to edge, the wordmark/logo placeholder is centered over the lower
 * third, and the art fades into the page canvas.
 */
export function TitleHeroSkeleton() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const artworkHeight = Math.round(
    Math.min(Math.max(height * 0.46, 360), 520) + insets.top,
  );
  return (
    <View
      className="w-full overflow-hidden bg-surface"
      style={{ height: artworkHeight }}
    >
      <SkeletonBlock
        style={[StyleSheet.absoluteFill, { borderRadius: 0 }]}
      />
      <CanvasFade start={0.52} end={1} />
      <View className="absolute inset-x-5 bottom-7 items-center">
        <SkeletonBlock className="w-[66%] h-[72px]" />
      </View>
    </View>
  );
}

/** Height of the carousel overlay under the hero logo (see `HeroCarousel`). */
const HERO_OVERLAY_HEIGHT = 164;

/**
 * Full home first paint, laid out like `HomeScreen`: the full-bleed carousel
 * hero (centered logo, meta line, play pill + info circle, two overview lines
 * and the slide dots), then poster shelves like `CatalogRow`.
 */
export function HomeSkeleton() {
  const insets = useSafeAreaInsets();
  const { heroHeight } = useHeroLayout();
  return (
    <View className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        scrollEnabled={false}
        contentContainerStyle={{ paddingBottom: 28 }}
      >
        <View
          className="w-full justify-end overflow-hidden"
          style={{ height: heroHeight + insets.top }}
        >
          <SkeletonBlock
            style={[StyleSheet.absoluteFill, { borderRadius: 0 }]}
          />
          <CanvasFade start={0.34} end={0.8} />
          {/* Logo and the "TV Show • TV-MA • 2022" line. */}
          <View
            className="items-center gap-3 px-6"
            style={{ paddingBottom: HERO_OVERLAY_HEIGHT + 12 }}
          >
            <SkeletonBlock className="w-[70%] h-[72px]" />
            <SkeletonBlock className="w-[150px] h-[13px] rounded-md" />
          </View>
          {/* Play pill and info circle, overview, slide dots. */}
          <View
            className="absolute bottom-0 left-6 right-6 items-center gap-3 pb-1.5"
            style={{ height: HERO_OVERLAY_HEIGHT }}
          >
            <View className="flex-row items-center justify-center gap-3">
              <SkeletonBlock className="w-[188px] h-[52px] rounded-full" />
              <SkeletonBlock className="w-[52px] h-[52px] rounded-full" />
            </View>
            <View className="min-h-[40px] w-full items-center gap-[6px] pt-[3px]">
              <SkeletonBlock className="w-[92%] h-3 rounded-md" />
              <SkeletonBlock className="w-[64%] h-3 rounded-md" />
            </View>
            <View className="h-9 flex-row items-center justify-center gap-2">
              <SkeletonBlock className="w-6 h-2 rounded-full" />
              {[0, 1, 2, 3].map((dot) => (
                <SkeletonBlock key={dot} className="w-2 h-2 rounded-full" />
              ))}
            </View>
          </View>
        </View>
        {[0, 1, 2].map((row) => (
          <PosterShelfSkeleton key={row} />
        ))}
      </ScrollView>
    </View>
  );
}

/** One search hit, laid out like `SearchResult`: a 96px poster beside the
 * title, a facts line and up to three overview lines. */
function SearchResultSkeleton() {
  return (
    <View className="flex-row gap-4 px-5 py-2">
      <SkeletonBlock className="w-24 aspect-[2/3]" />
      <View className="flex-1 gap-1 pt-1">
        <View className="h-5 justify-center">
          <SkeletonBlock className="w-[72%] h-[15px] rounded-md" />
        </View>
        <View className="h-4 justify-center">
          <SkeletonBlock className="w-[46%] h-3 rounded-md" />
        </View>
        <View>
          {["w-[96%]", "w-[90%]", "w-[58%]"].map((width) => (
            <View key={width} className="h-[17px] justify-center">
              <SkeletonBlock className={cn(width, "h-[11px] rounded-md")} />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * Search result rows. Used for the whole results area while both sources
 * load, and inserted into the results while the other source is still
 * resolving, so a fast local match never turns into a spinner.
 */
export function SearchResultRowsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <View className="gap-1.5">
      {Array.from({ length: rows }, (_, row) => (
        <SearchResultSkeleton key={row} />
      ))}
    </View>
  );
}

/** Search results: the "Movies & Shows" header and result rows. */
export function SearchResultsSkeleton() {
  return (
    <View className="flex-1 gap-1.5 overflow-hidden">
      <View className="h-5 justify-center px-5">
        <SkeletonBlock className="w-[132px] h-4 rounded-md" />
      </View>
      <SearchResultRowsSkeleton rows={5} />
    </View>
  );
}

/** Search landing: an 18px section heading over the wrapped poster grid. */
export function SearchHomeSkeleton() {
  const { width } = useAppLayout();
  const available = width - 40;
  const columns = Math.max(2, Math.floor(available / 150));
  const cardWidth = Math.floor((available - 12 * (columns - 1)) / columns);
  return (
    <View className="flex-1 gap-3 overflow-hidden">
      <View className="h-[22px] justify-center px-5">
        <SkeletonBlock className="w-[112px] h-[18px] rounded-md" />
      </View>
      <PosterGridSkeleton
        columns={columns}
        cardWidth={cardWidth}
        className="px-5"
      />
    </View>
  );
}

/** Library grid: same columns, card size and padding as LibraryTitles. */
export function LibraryGridSkeleton() {
  const { width } = useAppLayout();
  const { columns, cardWidth } = gridColumns(width);
  return (
    <PosterGridSkeleton
      columns={columns}
      cardWidth={cardWidth}
      className="flex-1 px-5 pt-1"
    />
  );
}

/** The responsive recommendation grid used on a movie's title page. */
function TitlePosterGridSkeleton() {
  const { bodyWidth } = usePageInset();
  const gap = 10;
  const { columns, cardWidth } = gridColumns(bodyWidth, {
    gutter: 0,
    gap,
    minCard: 140,
    minColumns: 3,
  });
  return (
    <PosterGridSkeleton
      columns={columns}
      cardWidth={cardWidth}
      columnGap={gap}
      rowGap={18}
      rows={2}
    />
  );
}

/**
 * First paint for an online title page. It mirrors the real mobile layout:
 * the centered hero wordmark, centered fact pills, stars with the watch-list
 * toggle, the centered synopsis, the pill tab strip, then the default tab
 * (episodes for a series, the recommendation grid for a movie), the floating
 * title-actions button and the fixed bottom action bar.
 *
 * Series and movies differ because their default tabs differ. Local titles
 * never use this: their detail reads from the device, so the screen renders
 * the canvas and then the page itself.
 */
export function TitleDetailSkeleton({
  series = true,
  hero,
}: {
  series?: boolean;
  /** Real artwork from the tapped card, painted instead of the placeholder. */
  hero?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { inset: pageInset } = usePageInset();
  // Same pills as the real strip: Episodes / More Like This / Details for a
  // series, More Like This / Details for a movie (label width + padding).
  const tabWidths = series ? [100, 132, 84] : [132, 84];
  return (
    <View className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        scrollEnabled={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 116 }}
      >
        {hero ?? <TitleHeroSkeleton />}
        <View className="gap-[18px] px-5 pt-5" style={{ paddingHorizontal: pageInset }}>
          {/* Centered fact pills (year, rating badge, length) and the one
              grouped genre pill, exactly like TitleFactLine. */}
          <View className="flex-row flex-wrap items-center justify-center gap-2">
            <SkeletonBlock className="w-[52px] h-[28px] rounded-full" />
            <SkeletonBlock className="w-[48px] h-[28px] rounded-full" />
            <SkeletonBlock className="w-[76px] h-[28px] rounded-full" />
            <SkeletonBlock className="w-[150px] h-[28px] rounded-full" />
          </View>

          {/* Centered star rating and the round watch-list toggle. */}
          <View className="flex-row items-center justify-center gap-3">
            <SkeletonBlock className="w-[105px] h-[21px] rounded-md" />
            <SkeletonBlock className="w-11 h-11 rounded-full" />
          </View>

          {/* Synopsis: four centered lines at the real 22px line height. */}
          <View className="items-center">
            {["w-full", "w-[94%]", "w-[97%]", "w-[58%]"].map((width) => (
              <View key={width} className="h-[22px] w-full items-center justify-center">
                <SkeletonBlock className={cn(width, "h-3.5 rounded-md")} />
              </View>
            ))}
          </View>

          {/* Pill tab strip. */}
          <View className="mt-1 flex-row flex-wrap gap-2">
            {tabWidths.map((width, index) => (
              <SkeletonBlock
                key={index}
                className="h-11 rounded-full"
                style={{ width }}
              />
            ))}
          </View>

          {series ? (
            <View className="gap-[18px]">
              <SeasonPickerSkeleton />
              <EpisodeListSkeleton count={4} />
            </View>
          ) : (
            <View className="pt-1">
              <TitlePosterGridSkeleton />
            </View>
          )}
        </View>
      </ScrollView>

      {/* The floating "More title actions" button (top right). */}
      <SkeletonBlock
        className="absolute right-5 h-11 w-11 rounded-full"
        style={{ top: insets.top + 12 }}
      />

      {/* Fixed bottom action bar: the play pill and one round action. */}
      <View
        className="absolute bottom-0 left-0 right-0 flex-row gap-3 border-t border-t-border bg-background px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 14), paddingHorizontal: pageInset }}
      >
        <SkeletonBlock
          className="rounded-full"
          style={{ flex: 1, height: control.height }}
        />
        <SkeletonBlock
          className="rounded-full"
          style={{ width: control.height, height: control.height }}
        />
      </View>
    </View>
  );
}

/**
 * What a page paints while a load is still too young for a skeleton (see
 * `useLoadingPhase`): the bare themed canvas, so a fast load goes straight
 * from canvas to content without a one-frame skeleton flash.
 */
export function PendingCanvas() {
  return <View className="flex-1 bg-background" />;
}
