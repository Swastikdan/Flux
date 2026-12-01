/**
 * Search before typing: Continue Watching, a grid of library titles and the
 * online trending grid, with per-source error notices.
 */

import type React from "react";
import { useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import type { ItemCard } from "@/core/library/catalog-api";
import { CatalogRow } from "@/features/catalog/components/catalog-row";
import type { OpenTitle } from "@/features/catalog/types";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";

export function SearchLanding({
  continueRow,
  localTitles,
  onlineTrending,
  onlineTrendingTitle,
  renderLandingCard,
  open,
  handlePlay,
  homeRetry,
  onlineHomeRetry,
  localHomeError,
  onlineHomeError,
  hasHomeContent,
  onlineMode,
  homeLoading,
}: {
  continueRow: { items: ItemCard[] } | undefined;
  localTitles: ItemCard[];
  onlineTrending: ItemCard[];
  onlineTrendingTitle: string | undefined;
  renderLandingCard: (item: ItemCard) => React.ReactNode;
  open: OpenTitle;
  handlePlay: (item: ItemCard) => void;
  homeRetry: () => void;
  onlineHomeRetry: () => void;
  localHomeError: string | null;
  onlineHomeError: string | null;
  hasHomeContent: boolean;
  onlineMode: boolean;
  homeLoading: boolean;
}) {
  const { navigate } = useRouter();
  return (
  <ScrollView
    className="flex-1"
    contentContainerStyle={{ paddingBottom: 32, gap: 22 }}
    keyboardShouldPersistTaps="handled"
    keyboardDismissMode="on-drag"
    showsVerticalScrollIndicator={false}
  >
    {continueRow && (
      <CatalogRow
        title="Continue Watching"
        items={continueRow.items}
        open={open}
        onPlay={handlePlay}
        isContinueWatching
        onChanged={homeRetry}
      />
    )}

    {localTitles.length > 0 && (
      <View className="gap-3">
        <Text className="px-5 font-archivo-bold text-[18px] tracking-[-0.3px] text-foreground">
          Your library
        </Text>
        <View className="flex-row flex-wrap gap-3 px-5">
          {localTitles.slice(0, 20).map(renderLandingCard)}
        </View>
        {localTitles.length > 20 && (
          <Button
            compact
            label="Browse all in Libraries"
            onPress={() => navigate("/libraries")}
            className="mx-5 self-start"
          />
        )}
      </View>
    )}

    {onlineTrending.length > 0 && (
      <View className="gap-3">
        <Text className="px-5 font-archivo-bold text-[18px] tracking-[-0.3px] text-foreground">
          {onlineTrendingTitle ?? "Trending today"}
        </Text>
        <View className="flex-row flex-wrap gap-3 px-5">
          {onlineTrending.map(renderLandingCard)}
        </View>
      </View>
    )}

    {!!localHomeError && hasHomeContent && (
      <View className="px-5">
        <Notice message={localHomeError} retry={homeRetry} />
      </View>
    )}
    {!!onlineHomeError && hasHomeContent && (
      <View className="px-5">
        <Notice
          message={onlineHomeError}
          retry={onlineHomeRetry}
        />
      </View>
    )}
    {onlineMode &&
      !onlineTrending.length &&
      !homeLoading &&
      !onlineHomeError && (
        <Text className="px-5 font-archivo-regular text-[14px] text-muted">
          Nothing is trending right now. Try again in a moment.
        </Text>
      )}
  </ScrollView>
  );
}
