import { usePagerGestureBoundary } from "@/shared/ui/swipe-pager";
import { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import { useEffect } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { prefetchImages } from "@/features/remote/lib/prefetch";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard } from "@/core/library/catalog-api";
import { Card } from "@/shared/ui/media-card";
import { OpenTitle } from "@/features/catalog/types";
import { CONTINUE_CARD_WIDTH, ContinueWatchingCard } from "@/features/catalog/components/continue-watching-card";
import { useColors } from "@/shared/theme";
import { ChevronRight, Play } from "@/shared/ui/icons";
import { useTitlePrefetch, useTitleIntent } from "@/features/catalog/hooks/use-title-prefetch";

export function CatalogRow({
  title,
  items,
  open,
  onPlay,
  isContinueWatching = false,
  onRowFocus,
  onChanged,
  onLongPressItem,
  allowTitleActions = true,
  cardWidth: cardWidthOverride,
  onlineFor,
  playOnPress = false,
  onSeeAll,
}: {
  title: string;
  items: ItemCard[];
  open: OpenTitle;
  onPlay?: (item: ItemCard) => void;
  isContinueWatching?: boolean;
  onRowFocus?: () => void;
  onChanged?: () => void;
  /** Override the local title action sheet, e.g. for a remote catalog. */
  onLongPressItem?: (item: ItemCard) => void;
  /** Turn off local-only actions (watched, delete from device). */
  allowTitleActions?: boolean;
  /** Catalog rows can be denser than the library's main cards. */
  cardWidth?: number;
  /** Mark individual cards as online in a mixed local/online row. */
  onlineFor?: (item: ItemCard) => boolean;
  /** Next Up rows should start playback instead of opening details. */
  playOnPress?: boolean;
  /** Shows a "See all" link on the right of the row header. */
  onSeeAll?: () => void;
}) {
  const pagerBoundary = usePagerGestureBoundary();
  const prefetch = useTitlePrefetch();
  const { api } = useClient();
  const titleIntent = useTitleIntent();
  const titleActions = useTitleActions();
  useEffect(() => {
    prefetchImages(
      items.slice(0, 6).map((item) => item.poster),
      6,
    );
  }, [items]);
  const colors = useColors();
  const cardWidth = cardWidthOverride ?? 150;
  const itemWidth = isContinueWatching ? CONTINUE_CARD_WIDTH : cardWidth;
  const longPress = (item: ItemCard) => {
    if (onLongPressItem) {
      onLongPressItem(item);
      return;
    }
    if (!allowTitleActions) return;
    titleActions(item, {
      play: () => (onPlay ? onPlay(item) : open(item.publicId)),
      continueWatching: isContinueWatching,
      onChanged,
    });
  };
  const canLongPress = Boolean(onLongPressItem) || allowTitleActions;
  return (
    <View className="mb-6 gap-1.5">
      <Pressable
        accessibilityRole={onSeeAll ? "button" : "header"}
        accessibilityLabel={onSeeAll ? `See all ${title}` : title}
        disabled={!onSeeAll}
        hitSlop={6}
        onPress={onSeeAll}
        className="mb-1 flex-row items-center gap-2 self-start px-5 active:opacity-60"
      >
        {isContinueWatching && (
          <View className="h-[22px] w-[22px] items-center justify-center rounded-full bg-accent">
            <Play size={12} color={colors.onBrand} fill={colors.onBrand} />
          </View>
        )}
        <Text className="font-archivo-bold text-[16px] tracking-[-0.3px] text-foreground">{title}</Text>
        {onSeeAll && <ChevronRight size={16} color={colors.ink} strokeWidth={2.4} />}
      </Pressable>

      <FlatList {...pagerBoundary}
        {...prefetch}
        horizontal
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={3}
        data={items}
        getItemLayout={(_, index) => ({
          length: itemWidth + 12,
          offset: 20 + (itemWidth + 12) * index,
          index,
        })}
        keyExtractor={(item) => item.publicId}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
        renderItem={({ item }) =>
          isContinueWatching ? (
            <ContinueWatchingCard
              item={item}
              api={api}
              onLongPress={canLongPress ? () => longPress(item) : undefined}
              onFocus={() => {
                onRowFocus?.();
              }}
              onPress={() => {
                if (onPlay) {
                  onPlay(item);
                } else {
                  open(item.publicId);
                }
              }}
            />
          ) : (
            <Card
              width={cardWidth}
              item={item}
              onPressIn={playOnPress && onPlay ? undefined : () => titleIntent(item)}
              api={api}
              online={onlineFor?.(item) ?? false}
              onLongPress={canLongPress ? () => longPress(item) : undefined}
              onFocus={() => {
                onRowFocus?.();
              }}
              onPress={() => {
                if (playOnPress && onPlay) onPlay(item);
                else open(item.publicId);
              }}
            />
          )
        }
      />
    </View>
  );
}
