import React from "react";
import { Text, View } from "react-native";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import { prefetchTitleCards, useTitleIntent } from "@/features/catalog/hooks/use-title-prefetch";
import { Card } from "@/shared/ui/media-card";
import { Notice } from "@/shared/ui/notice";
import { gridColumns, usePageInset } from "@/shared/hooks/use-app-layout";
import { PosterGridSkeleton } from "@/shared/ui/skeleton";

const GAP = 10;

/**
 * The "More Like This" tab: a poster grid of recommendations, sized from the
 * page body: three titles on a phone, more on wider tablet layouts, and never
 * any horizontal scrolling.
 */
export function MoreLikeThis({
  items,
  api,
  loading,
  error,
  retry,
  onSelect,
  onLongPress,
}: {
  items: ItemCard[];
  api: LocalCatalog;
  loading: boolean;
  error?: string | null;
  retry?: () => void;
  onSelect: (item: ItemCard) => void;
  onLongPress?: (item: ItemCard) => void;
}) {
  const titleIntent = useTitleIntent();
  const { bodyWidth } = usePageInset();
  const { columns, cardWidth } = gridColumns(bodyWidth, {
    gutter: 0,
    gap: GAP,
    minCard: 140,
    minColumns: 3,
  });
  React.useEffect(() => {
    prefetchTitleCards(items.slice(0, columns * 3), api);
  }, [api, items, columns]);

  if (loading) {
    return (
      <PosterGridSkeleton
        columns={columns}
        cardWidth={cardWidth}
        columnGap={GAP}
        rowGap={18}
        className="pt-1"
      />
    );
  }

  if (error) return <Notice message={error} retry={retry} />;

  if (!items.length) {
    return (
      <View className="items-center gap-1.5 px-6 py-10">
        <Text className="text-center font-archivo-bold text-[15px] text-foreground">
          Nothing similar yet
        </Text>
        <Text className="text-center font-archivo-regular text-[13px] leading-[19px] text-muted">
          No similar titles were found for this one yet. Check back after the
          catalog refreshes.
        </Text>
      </View>
    );
  }

  return (
    <View className="flex-row flex-wrap gap-x-2.5 gap-y-[18px] pt-1">
      {items.map((item) => {
        const remote = item.publicId.startsWith("remote:");
        return (
          <Card
            key={item.publicId}
            width={cardWidth}
            item={item}
            onPressIn={() => titleIntent(item)}
            api={api}
            online={remote}
            onPress={() => onSelect(item)}
            onLongPress={
              onLongPress ? () => onLongPress(item) : undefined
            }
          />
        );
      })}
    </View>
  );
}
