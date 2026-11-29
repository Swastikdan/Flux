import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard } from "@/core/library/catalog-api";
import { useColors, withAlpha } from "@/shared/theme";
import { Globe } from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";

/** "TV Show • TV-MA • 2022": the one centered line under the hero logo. */
export function heroMeta(item: ItemCard) {
  return [
    item.kind === "series" ? "TV Show" : item.kind === "movie" ? "Movie" : null,
    item.certification,
    item.year ? String(item.year) : null,
  ].filter(Boolean).join(" • ");
}

/**
 * Full-bleed key art with the title logo and a centered metadata line. The
 * carousel draws the play pill, overview and slide dots over its lower edge,
 * clear of `contentBottom`.
 */
export function Hero({
  item,
  logo,
  contentBottom = 28,
  online = false,
}: {
  item: ItemCard;
  logo?: string | null;
  contentBottom?: number;
  online?: boolean;
}) {
  const { api, preferences } = useClient();
  const colors = useColors();
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const meta = heroMeta(item);
  const art = item.poster ?? item.backdrop;
  return (
    <View
      className="w-full justify-end overflow-hidden"
      style={{ height: 600 + insets.top }}
    >
      {art ? (
        <PosterImage
          source={api.image(art)}
          style={StyleSheet.absoluteFill as never}
          resizeMode="cover"
        />
      ) : null}
      <LinearGradient
        colors={[withAlpha(colors.canvas, 0), withAlpha(colors.canvas, 0.55), withAlpha(colors.canvas, 0.92), colors.canvas]}
        locations={[0.3, 0.55, 0.78, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View
        className="items-center gap-3 px-6"
        style={{ paddingBottom: contentBottom }}
      >
        {logo && failedLogo !== logo ? (
          <Image
            source={api.image(logo)}
            accessibilityLabel={item.name}
            style={{ height: 96, width: "88%" }}
            onError={() => setFailedLogo(logo)}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        ) : (
          <Text
            className="text-center font-archivo-black text-[28px] leading-[32px] tracking-[-0.5px] text-foreground"
            numberOfLines={2}
            selectable={false}
          >
            {item.name}
          </Text>
        )}
        {(!!meta || online && preferences.mode === "hybrid") && (
          <View className="flex-row items-center gap-1.5">
            {!!meta && (
              <Text
                className="font-archivo-bold text-[13px] text-foreground"
                selectable={false}
              >
                {meta}
              </Text>
            )}
            {/* Only hybrid mode mixes local and online titles, so only it
             * needs the globe to tell them apart. */}
            {online && preferences.mode === "hybrid" && (
              <View accessible accessibilityLabel="Online title">
                <Globe size={13} color={colors.ink} strokeWidth={2.1} />
              </View>
            )}
          </View>
        )}
      </View>
    </View>
  );
}
