import type { LocalCatalog , ItemCard } from "@/core/library/catalog-api";
import { useState } from "react";
import { Text,View } from "react-native";
import { Tappable } from "@/shared/ui/tappable";
import { LONG_PRESS_MS } from "@/shared/lib/press";
import { PosterImage } from "@/shared/ui/poster-image";

export const CONTINUE_CARD_WIDTH = 248;

export function ContinueWatchingCard({
  item,
  api,
  preferred,
  onPress,
  onLongPress,
  onFocus,
}: {
  item: ItemCard;
  api: LocalCatalog;
  preferred?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onFocus?: () => void;
}) {
  const position = item.watch?.position || 0;
  const duration =
    item.watch?.duration || (item.runtime ? item.runtime * 60 : 0);
  const progressRatio =
    duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
  const isSeries = item.kind === "series";
  const rawName = String(item.name || "").trim();
  const cleanedName = rawName
    .replace(
      /^(?:S\d+[\s._-]*E\d+|Season\s*\d+\s*Episode\s*\d+|Episode\s*\d+)\s*[:·._-]?\s*/i,
      "",
    )
    .trim();
  const [focus, setFocus] = useState(false);
  const title = item.parentTitle || cleanedName || rawName;
  const episodeCode = !isSeries && item.episodeNumber != null
    ? `${item.seasonNumber != null ? `S${item.seasonNumber} ` : ""}E${item.episodeNumber}`
    : null;
  let subtitle = episodeCode
    ? [episodeCode, item.parentTitle ? cleanedName : null].filter(Boolean).join(" · ")
    : "";
  // Never repeat the title as its own subtitle
  if (subtitle === title) subtitle = "";
  return (
    <Tappable
      feedback="scale"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={LONG_PRESS_MS}
      onFocus={() => {
        setFocus(true);
        onFocus?.();
      }}
      onBlur={() => setFocus(false)}
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(", ")}
      style={{ width: CONTINUE_CARD_WIDTH }}
      className="gap-1.5"
    >
      <View className="aspect-[16/9] w-full overflow-hidden rounded-lg bg-surface-secondary">
        {(item.backdrop || item.poster) && (
          <PosterImage source={api.image(item.backdrop || item.poster)} />
        )}
        {focus && (
          <View
            className="absolute inset-0 rounded-lg border-2 border-foreground"
            pointerEvents="none"
          />
        )}
        {progressRatio > 0 && (
          <View className="absolute bottom-0 left-0 right-0 h-1 bg-black/40">
            <View
              className="h-full bg-accent"
              style={{ width: `${Math.round(progressRatio * 100)}%` }}
            />
          </View>
        )}
      </View>
      <View>
        <Text
          className="font-archivo-bold text-[13px] leading-[17px] text-foreground"
          numberOfLines={1}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            className="font-archivo-regular text-[11px] leading-[15px] text-muted"
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        )}
      </View>
    </Tappable>
  );
}
