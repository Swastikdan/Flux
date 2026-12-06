/**
 * Placeholder views a title page shows before its detail is available: the
 * tapped card's hero (young load), a skeleton (slow load), or an error.
 */
import { View } from "react-native";
import type { ItemCard } from "@/core/library/catalog-api";
import { TopFade } from "@/features/catalog/components/top-fade";
import { AlertCircle, WifiOff } from "@/shared/ui/icons";
import { PageState } from "@/shared/ui/page-state";
import { TitleDetailSkeleton } from "@/shared/ui/skeleton";
import { TitleBackButton } from "@/features/title/components/title-back-button";
import { TitleHero } from "@/features/title/components/title-hero";

export function TitleLoadingView({
  pending,
  preview,
  series,
  back,
}: {
  /** A young load paints only the preview artwork, never skeleton blocks. */
  pending: boolean;
  preview: ItemCard | null;
  series: boolean;
  back: () => void;
}) {
  if (pending) {
    return (
      <View className="flex-1 bg-background">
        {preview ? <TitleHero item={preview} logo={preview.logo} /> : null}
        <TitleBackButton onPress={back} />
      </View>
    );
  }
  return (
    <View className="flex-1 bg-background">
      <TopFade />
      <TitleDetailSkeleton
        series={series}
        hero={preview ? <TitleHero item={preview} logo={preview.logo} /> : undefined}
      />
      <TitleBackButton onPress={back} />
    </View>
  );
}

export function TitleErrorView({
  offline,
  error,
  retry,
  back,
}: {
  /** An online title opened without a connection. */
  offline: boolean;
  error: string | null;
  retry: () => void;
  back: () => void;
}) {
  return (
    <View className="flex-1 bg-background">
      <TitleBackButton onPress={back} />
      <PageState
        icon={offline ? WifiOff : AlertCircle}
        title={offline ? "You're offline" : "Couldn't load this title"}
        message={
          offline
            ? "Connect to the internet to load this title. Downloaded titles still play offline."
            : error || "This title could not be loaded."
        }
        onAction={retry}
      />
    </View>
  );
}
