/**
 * The block under a title's fact line: a link to the other copy (device or
 * Flux Server), the rating with the Watch List toggle, and the synopsis with
 * a More/Less Details control when it exceeds four lines.
 */
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import type { ItemCard } from "@/core/library/catalog-api";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Minus, Plus } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";
import { TitleRating } from "@/features/title/components/title-facts";

export function TitleSummary({
  alternateSource,
  rating,
  watchlisted,
  watchlistBusy,
  onToggleWatchlist,
  overview,
  expanded,
  onExpandedChange,
  overflows,
  onOverflowsChange,
}: {
  alternateSource: ItemCard | null;
  rating: number | null;
  watchlisted: boolean;
  watchlistBusy: boolean;
  onToggleWatchlist: () => void;
  overview: string;
  /** Expansion state is owned by the screen so it survives reloads. */
  expanded: boolean;
  onExpandedChange: (update: (current: boolean) => boolean) => void;
  overflows: boolean;
  onOverflowsChange: (overflows: boolean) => void;
}) {
  const colors = useColors();
  const { push } = useRouter();
  return (
    <>
      {alternateSource && (
        <Tappable
          feedback="button"
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel={
            alternateSource.source === "server"
              ? "Open the Flux Server copy"
              : "Open the device copy"
          }
          onPress={() =>
            push({
              pathname: "/item/[id]",
              params: { id: alternateSource.publicId },
            })
          }
          className="min-h-11 justify-center self-center rounded-full bg-surface-secondary px-4"
        >
          <Text className="font-archivo-medium text-[12px] text-foreground">
            {alternateSource.source === "server"
              ? "Also on Flux Server · Open server copy"
              : "Also on this device · Open device copy"}
          </Text>
        </Tappable>
      )}

      <View className="flex-row items-center justify-center gap-3">
        <TitleRating rating={rating} />
        <Tappable
          feedback="button"
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel={
            watchlisted
              ? "Remove from Watch List"
              : "Add to Watch List"
          }
          accessibilityState={{
            disabled: watchlistBusy,
            selected: watchlisted,
          }}
          disabled={watchlistBusy}
          onPress={onToggleWatchlist}
          className={cn(
            "h-11 w-11 items-center justify-center rounded-full border",
            watchlisted
              ? "border-accent bg-accent"
              : "border-transparent bg-surface-secondary",
            watchlistBusy && "opacity-40",
          )}
        >
          {watchlisted ? (
            <Minus size={17} color={colors.onBrand} strokeWidth={2.4} />
          ) : (
            <Plus size={17} color={colors.ink} strokeWidth={2.4} />
          )}
        </Tappable>
      </View>

      <View className="gap-2">
        <View>
          <Text
            className="text-center font-archivo-regular text-[14px] leading-[22px] text-foreground/80"
            numberOfLines={expanded ? undefined : 4}
          >
            {overview}
          </Text>
          {/* Measure the untruncated text once so the link only appears
              when the synopsis actually exceeds the four visible lines. */}
          <View
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            className="absolute inset-x-0 top-0 opacity-0"
          >
            <Text
              className="text-center font-archivo-regular text-[14px] leading-[22px] text-foreground/80"
              onTextLayout={(event) =>
                onOverflowsChange(event.nativeEvent.lines.length > 4)
              }
            >
              {overview}
            </Text>
          </View>
        </View>
        {overflows && (
          <Tappable
            haptic="light"
            accessibilityRole="button"
            accessibilityLabel={
              expanded ? "Show less" : "Show more details"
            }
            accessibilityState={{ expanded }}
            onPress={() => onExpandedChange((current) => !current)}
            className="min-h-11 justify-center self-center px-3"
          >
            <Text className="font-archivo-bold text-[13px] tracking-[0.1px] text-accent">
              {expanded ? "Less Details" : "More Details"}
            </Text>
          </Tappable>
        )}
      </View>
    </>
  );
}
