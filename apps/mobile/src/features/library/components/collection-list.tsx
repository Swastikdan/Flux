/**
 * The Library "Collections" tab: automatic franchise groups (opened in
 * place) and custom collections (opened on their own page), with create
 * actions for the empty state and footer.
 */

import { useRouter } from "expo-router";
import { FlatList, Pressable, Text, View } from "react-native";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard } from "@/core/library/catalog-api";
import type { CollectionRow } from "@/features/library/lib/collection-rows";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { Button } from "@/shared/ui/button";
import { ChevronRight, Film, Folder, Plus } from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";

export function CollectionList({
  collectionRows,
  setCollection,
}: {
  collectionRows: CollectionRow[];
  /** Open an automatic collection's titles in place. */
  setCollection: (collection: { name: string; items: ItemCard[] }) => void;
}) {
  const colors = useColors();
  const router = useRouter();
  const { api } = useClient();
  return (
    <FlatList
      data={collectionRows}
      keyExtractor={(entry) => entry.key}
      contentContainerStyle={{
        flexGrow: 1,
        gap: 10,
        paddingHorizontal: 20,
        paddingBottom: 24,
        paddingTop: 12,
      }}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.kind === "automatic" ? "automatic" : "custom"} collection ${item.name}`}
          onPress={() => {
            triggerHaptic("light");
            if (item.kind === "automatic") {
              setCollection({ name: item.name, items: item.items });
            } else {
              router.push({
                pathname: "/custom-collections",
                params: { id: item.id },
              });
            }
          }}
          className="flex-row items-center gap-3 rounded-[18px] bg-surface p-3 active:opacity-70"
        >
          {item.poster ? (
            <PosterImage
              source={api.image(item.poster)}
              style={{ width: 44, height: 64, borderRadius: 8 }}
            />
          ) : (
            <View className="h-[64px] w-[44px] items-center justify-center rounded-[8px] bg-surface-secondary">
              {item.kind === "automatic" ? (
                <Film size={20} color={colors.quiet} />
              ) : (
                <Folder size={20} color={colors.quiet} />
              )}
            </View>
          )}
          <View className="flex-1 gap-0.5">
            <Text
              className="font-archivo-bold text-[15px] text-foreground"
              numberOfLines={1}
            >
              {item.name}
            </Text>
            <Text className="font-archivo-regular text-[12px] text-muted">
              {item.kind === "automatic"
                ? item.count === 1
                  ? "1 movie · Automatic"
                  : `${item.count} movies · Automatic`
                : item.count === 1
                  ? "1 title · Custom"
                  : `${item.count} titles · Custom`}
            </Text>
          </View>
          <ChevronRight
            size={18}
            color={colors.muted}
            strokeWidth={2}
          />
        </Pressable>
      )}
      ListEmptyComponent={
        <View className="flex-1 items-center justify-center gap-3 px-6 pb-16">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-surface">
            <Folder size={28} color={colors.brandLight} />
          </View>
          <Text className="text-center font-archivo-bold text-[22px] leading-[28px] text-foreground">
            No collections yet
          </Text>
          <Text className="max-w-[300px] text-center font-archivo-regular text-[14px] leading-[21px] text-muted">
            Franchise collections appear here automatically from TMDB.
            Create your own to group titles for a mood or a movie night.
          </Text>
          <Button
            primary
            label="Create collection"
            onPress={() =>
              router.push({
                pathname: "/custom-collections",
                params: { create: "1" },
              })
            }
            className="mt-2 min-w-[170px]"
          />
        </View>
      }
      ListFooterComponent={
        collectionRows.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/custom-collections",
                params: { create: "1" },
              })
            }
            className="mt-2 flex-row items-center justify-center gap-2 rounded-[18px] border border-border px-4 py-3 active:opacity-70"
          >
            <Plus size={16} color={colors.ink} strokeWidth={2} />
            <Text className="font-archivo-medium text-[14px] text-foreground">
              New collection
            </Text>
          </Pressable>
        ) : null
      }
      showsVerticalScrollIndicator={false}
    />
  );
}
