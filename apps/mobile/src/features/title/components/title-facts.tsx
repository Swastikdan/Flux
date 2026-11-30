import React from "react";
import { Text, View } from "react-native";
import type { ItemCard, TitleDetail } from "@/core/library/catalog-api";
import { useColors, withAlpha } from "@/shared/theme";
import { Globe, Star } from "@/shared/ui/icons";

/** "4K", "HD" or "SD" from an analysed file, for the badge beside the facts. */
export function qualityLabel(detail: TitleDetail | null): string | null {
  const height = detail?.file?.height;
  if (!height) return null;
  return height >= 2160 ? "4K" : height >= 720 ? "HD" : "SD";
}

function FactChip({ children, label }: React.PropsWithChildren<{ label?: string }>) {
  return (
    <View
      accessibilityLabel={label}
      className="min-h-[28px] flex-row items-center justify-center rounded-full bg-foreground/10 px-3"
    >
      {children}
    </View>
  );
}

/** The centered row of fact pills under the hero: age rating or quality,
 * length and genres. */
export function TitleFactLine({
  item,
  detail,
  online,
  isOffline,
}: {
  item: ItemCard;
  detail: TitleDetail | null;
  online: boolean;
  isOffline: boolean;
}) {
  const colors = useColors();
  const genres = (
    detail?.metadata?.genres?.length ? detail.metadata.genres : item.genres
  ).slice(0, 3);
  const badge =
    detail?.metadata?.certification || qualityLabel(detail) || null;
  const showOnline = online && !isOffline;
  const seasons = detail?.seasons?.length ?? 0;
  const facts = [
    item.year ? String(item.year) : null,
    badge,
    item.kind === "series"
      ? seasons > 0
        ? `${seasons} ${seasons === 1 ? "Season" : "Seasons"}`
        : null
      : item.runtime
        ? `${item.runtime}min`
        : null,
  ].filter((fact): fact is string => Boolean(fact));

  if (!showOnline && !facts.length && !genres.length) return null;
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-2">
      {showOnline ? (
        <FactChip label="Online title">
          <Globe size={13} color={colors.ink} strokeWidth={2} />
        </FactChip>
      ) : null}
      {facts.map((fact) => (
        <FactChip key={fact}>
          <Text className="font-archivo-medium text-[12px] text-foreground">
            {fact}
          </Text>
        </FactChip>
      ))}
      {genres.length > 0 && (
        // Genres read as one grouped pill, segmented by hairline dividers,
        // instead of a separate pill each.
        <FactChip label={`Genres: ${genres.join(", ")}`}>
          {genres.map((genre, index) => (
            <React.Fragment key={genre}>
              {index > 0 && (
                <View
                  className="mx-2.5 h-3 w-px"
                  style={{ backgroundColor: withAlpha(colors.ink, 0.28) }}
                />
              )}
              <Text
                numberOfLines={1}
                className="font-archivo-medium text-[12px] text-foreground"
              >
                {genre}
              </Text>
            </React.Fragment>
          ))}
        </FactChip>
      )}
    </View>
  );
}

const STAR_SIZE = 21;

/** Five stars showing the score out of five. Filled stars follow the theme ink
 * so they read black in light mode and white in dark mode. */
export function TitleRating({ rating }: { rating: number | null }) {
  const colors = useColors();
  if (rating == null) return null;
  const score = Math.max(0, Math.min(5, rating / 2));
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={`Average rating ${score.toFixed(1)} out of 5`}
      style={{ width: STAR_SIZE * 5, height: STAR_SIZE }}
    >
      <View className="flex-row">
        {Array.from({ length: 5 }, (_, index) => (
          <Star
            key={index}
            size={STAR_SIZE}
            color={withAlpha(colors.ink, 0.22)}
            fill={withAlpha(colors.ink, 0.22)}
            strokeWidth={1.4}
          />
        ))}
      </View>
      <View
        className="absolute inset-y-0 left-0 overflow-hidden"
        style={{ width: (score / 5) * STAR_SIZE * 5 }}
      >
        <View className="flex-row">
          {Array.from({ length: 5 }, (_, index) => (
            <Star
              key={index}
              size={STAR_SIZE}
              color={colors.ink}
              fill={colors.ink}
              strokeWidth={1.4}
            />
          ))}
        </View>
      </View>
    </View>
  );
}
