/** A single search hit row for the search results list. */

import { Text, View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard } from "@/core/library/catalog-api";
import { rememberTitlePreview } from "@/core/library/title-prefetch";
import { LONG_PRESS_MS } from "@/shared/lib/press";
import { useColors } from "@/shared/theme";
import { Check, Globe } from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";
import { Tappable } from "@/shared/ui/tappable";

/** One search hit: artwork beside its title, facts and overview. */
export function SearchResult({
  item,
  api,
  online,
  onPress,
  onLongPress,
}: {
  item: ItemCard;
  api: ReturnType<typeof useClient>["api"];
  online: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const colors = useColors();
  const { preferences } = useClient();
  const episode = item.kind === "episode";
  const art = episode ? item.still ?? item.backdrop ?? item.poster : item.poster ?? item.backdrop;
  const meta = episode
    ? [item.parentTitle, item.seasonNumber != null && item.episodeNumber != null
        ? `S${item.seasonNumber} E${item.episodeNumber}` : null]
    : [item.certification, item.year ? String(item.year) : null, item.runtime ? `${item.runtime}min` : null];
  const facts = meta.filter(Boolean).join(" • ");
  return (
    <Tappable
      feedback="scale"
      accessibilityRole="button"
      accessibilityLabel={[item.name, facts].filter(Boolean).join(", ")}
      onPress={() => {
        rememberTitlePreview(item);
        onPress();
      }}
      onLongPress={onLongPress}
      delayLongPress={LONG_PRESS_MS}
      className="flex-row gap-4 px-5 py-2"
    >
      <View
        className="overflow-hidden rounded-lg bg-surface-secondary"
        style={episode ? { width: 136, aspectRatio: 16 / 9 } : { width: 96, aspectRatio: 2 / 3 }}
      >
        <PosterImage source={art ? api.image(art) : undefined} />
        {online && preferences.mode === "hybrid" && (
          <View accessibilityLabel="Online title" className="absolute left-1.5 top-1.5 h-6 w-6 items-center justify-center rounded-full bg-black/60">
            <Globe size={13} color="#fff" strokeWidth={2.1} />
          </View>
        )}
        {item.watch?.played && (
          <View className="absolute right-1.5 top-1.5 h-6 w-6 items-center justify-center rounded-full bg-accent">
            <Check size={14} color={colors.onBrand} strokeWidth={2.8} />
          </View>
        )}
      </View>
      <View className="flex-1 gap-1 pt-1">
        <Text numberOfLines={2} className="font-archivo-bold text-[15px] leading-5 text-foreground">
          {item.name}
        </Text>
        {!!facts && (
          <Text numberOfLines={1} className="font-archivo-medium text-[12px] text-foreground/80">
            {facts}
          </Text>
        )}
        {!!item.overview && (
          <Text numberOfLines={3} className="font-archivo-regular text-[12px] leading-[17px] text-muted">
            {item.overview}
          </Text>
        )}
      </View>
    </Tappable>
  );
}
