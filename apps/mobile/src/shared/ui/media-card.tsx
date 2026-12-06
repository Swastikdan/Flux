import { useState } from "react";
import { Text,View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard,LocalCatalog } from "@/core/library/catalog-api";
import { rememberTitlePreview } from "@/core/library/title-prefetch";
import { LONG_PRESS_MS } from "@/shared/lib/press";
import { useColors } from "@/shared/theme";
import { Check, Film, Tv, Globe, HardDrive } from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";
import { Tappable } from "@/shared/ui/tappable";

// Lifts light badges off bright artwork.
const badgeShadow = { shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 4, elevation: 3 };

export function Card({
  item,
  api,
  onPress,
  onPressIn,
  onLongPress,
  preferred,
  onFocus,
  width,
  online = false,
}: {
  item: ItemCard;
  api: LocalCatalog;
  onPress: () => void;
  /** Touch-down, before the press completes: start loading the title. */
  onPressIn?: () => void;
  onLongPress?: () => void;
  preferred?: boolean;
  onFocus?: () => void;
  width?: number;
  /** Online catalog item: shown with the globe badge on the poster. */
  online?: boolean;
}) {
  const colors = useColors();
  const { preferences } = useClient();
  const [focus, setFocus] = useState(false);
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const isEpisode = item.kind === "episode";
  const aspectRatio = isEpisode ? 16 / 9 : 2 / 3;
  const cardWidth = width || 150;
  const hasProgress = !!item.watch && !item.watch.played;
  const isWatched = item.watch?.played;
  // Prefer the poster, but a backdrop is still a title card: only fall back to
  // the text treatment when neither artwork is available (or both fail).
  const artwork =
    item.poster && failedPoster !== item.poster
      ? item.poster
      : item.backdrop && failedPoster !== item.backdrop
        ? item.backdrop
        : null;
  const showPoster = Boolean(artwork);
  const showOnline = online && preferences.mode === "hybrid";
  const title = item.parentTitle && !isEpisode ? `${item.parentTitle}: ${item.name}` : item.name;
  const subtitle = isEpisode
    ? [item.parentTitle, item.episodeNumber != null ? `E${item.episodeNumber}` : null].filter(Boolean).join(" · ")
    : item.year ? String(item.year) : "";
  return (
    <Tappable
      feedback="scale"
      accessibilityRole="button"
      accessibilityLabel={`${item.parentTitle ? item.parentTitle + ", " : ""}${item.name}${showOnline ? ", online" : ""}${isWatched ? ", watched" : ""}`}
      onFocus={() => {
        setFocus(true);
        onFocus?.();
      }}
      onBlur={() => setFocus(false)}
      pressRetentionOffset={16}
      onPressIn={onPressIn}
      onPress={() => {
        rememberTitlePreview(item);
        onPress();
      }}
      onLongPress={onLongPress}
      delayLongPress={LONG_PRESS_MS}
      style={{ width: cardWidth }}
      className="gap-1.5"
    >
      <View
        style={{ aspectRatio }}
        className="items-center justify-center overflow-hidden rounded-lg bg-surface-secondary"
      >
        {showPoster ? (
          <>
            <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
              {item.kind === "series" ? <Tv size={40} color={colors.quiet} /> : <Film size={40} color={colors.quiet} />}
            </View>
            <PosterImage
              source={api.image(artwork!)}
              onError={() => setFailedPoster(artwork)}
            />
          </>
        ) : (
          <View className="absolute inset-0 items-center justify-center px-3" pointerEvents="none">
            <Text
              numberOfLines={3}
              className="text-center font-archivo-bold text-[15px] leading-5 text-foreground/80"
            >
              {title}
            </Text>
          </View>
        )}
        {focus && (
          <View className="absolute inset-0 rounded-lg border-2 border-foreground" pointerEvents="none" />
        )}
        <View className="absolute left-1.5 top-1.5 flex-row gap-1" pointerEvents="none">
          {showOnline && (
            <View accessibilityLabel="Online title" className="h-6 w-6 items-center justify-center rounded-full bg-black/60">
              <Globe size={13} color="#fff" strokeWidth={2.1} />
            </View>
          )}
          {item.source === "server" && (
            <View accessibilityLabel="Flux Server title" className="h-6 w-6 items-center justify-center rounded-full bg-black/60">
              <HardDrive size={12} color="#fff" strokeWidth={2} />
            </View>
          )}
        </View>
        {isWatched && (
          <View
            pointerEvents="none"
            className="absolute right-1.5 top-1.5 h-6 w-6 items-center justify-center rounded-full bg-accent"
            style={badgeShadow}
          >
            <Check size={14} color={colors.onBrand} strokeWidth={2.8} />
          </View>
        )}
        {hasProgress && (
          <View className="absolute bottom-0 left-0 right-0 h-1 bg-black/40" pointerEvents="none">
            <View className="h-full bg-accent" style={{ width: `${item.watch!.percent}%` }} />
          </View>
        )}
      </View>
      <View>
        <Text numberOfLines={1} className="font-archivo-bold text-[12px] leading-4 text-foreground">
          {isEpisode ? item.name : title}
        </Text>
        {!!subtitle && (
          <Text numberOfLines={1} className="font-archivo-regular text-[11px] leading-[15px] text-muted">
            {subtitle}
          </Text>
        )}
      </View>
    </Tappable>
  );
}
