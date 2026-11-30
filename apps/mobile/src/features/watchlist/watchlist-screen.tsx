/// Local watchlist: movies and series saved from any title page.
import { FlatList } from "react-native";
import { gridColumns, useAppLayout } from "@/shared/hooks/use-app-layout";
import { Screen } from "@/shared/ui/screen";
import { useClient } from "@/core/client/client-provider";
import { useResource } from "@/core/resources/use-resource";
import { useMediaNavigation } from "@/shared/navigation/use-media-navigation";
import { Card } from "@/shared/ui/media-card";
import { PageState } from "@/shared/ui/page-state";
import { Reveal } from "@/shared/ui/reveal";
import { PosterGridSkeleton, PendingCanvas } from "@/shared/ui/skeleton";
import { useLoadingPhase } from "@/shared/hooks/use-deferred-loading";
import { ListVideo } from "@/shared/ui/icons";
import { useTitleIntent } from "@/features/catalog/hooks/use-title-prefetch";

export function WatchlistScreen() {
  const { width } = useAppLayout();
  const { api } = useClient();
  const titleIntent = useTitleIntent();
  const navigation = useMediaNavigation();
  const watchlist = useResource((signal) => api.watchlist(signal), [api]);
  const items = watchlist.value ?? [];
  const loading = watchlist.loading && !watchlist.value;
  const loadPhase = useLoadingPhase(loading);
  const { columns, cardWidth } = gridColumns(width);

  return (
    <Screen title="Watchlist">
      <Reveal
        phase={loadPhase !== "done" ? loadPhase : watchlist.error || items.length === 0 ? "state" : "ready"}
      >
        {loadPhase === "pending" ? (
          <PendingCanvas />
        ) : loadPhase === "loading" ? (
          <PosterGridSkeleton columns={columns} cardWidth={cardWidth} rowGap={14} className="flex-1 p-5" />
        ) : watchlist.error ? (
          <PageState
            title="Couldn’t load your watchlist"
            message={watchlist.error}
            onAction={watchlist.retry}
          />
        ) : items.length === 0 ? (
          <PageState
            icon={ListVideo}
            title="Your watchlist is empty"
            message="Open any movie or show and tap the bookmark to keep it here."
          />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(item) => item.publicId}
            key={columns}
            numColumns={columns}
            contentContainerStyle={{ padding: 20, gap: 14 }}
            columnWrapperStyle={{ gap: 12 }}
            renderItem={({ item }) => (
              <Card
                item={item}
                onPressIn={() => titleIntent(item)}
                api={api}
                width={cardWidth}
                onPress={() => navigation.open(item.publicId)}
              />
            )}
            showsVerticalScrollIndicator={false}
          />
        )}
      </Reveal>
    </Screen>
  );
}
