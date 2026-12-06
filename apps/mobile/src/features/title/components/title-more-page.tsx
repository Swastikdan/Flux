/**
 * The "More Like This" tab of a title page. Recommendations that came from
 * TMDB open the online title page; library matches open the local one.
 */
import { useRouter } from "expo-router";
import type { ItemCard, LocalCatalog } from "@/core/library/catalog-api";
import type { useTitleActions } from "@/features/catalog/hooks/use-title-actions";
import type { useRemoteTitleActions } from "@/features/remote/hooks/use-remote-title-actions";
import type { useRecommendations } from "@/features/remote/lib/use-recommendations";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { MoreLikeThis } from "@/features/title/components/more-like-this";

export function TitleMorePage({
  api,
  recommendations,
  enabled,
  titleActions,
  remoteActions,
}: {
  api: LocalCatalog;
  recommendations: ReturnType<typeof useRecommendations>;
  /** False while the fetch is deferred; the page shows its loading state. */
  enabled: boolean;
  titleActions: ReturnType<typeof useTitleActions>;
  remoteActions: ReturnType<typeof useRemoteTitleActions>;
}) {
  const { push } = useRouter();
  const remoteNavigation = useRemoteNavigation();
  const openRecommendation = (recommended: ItemCard) => {
    const remoteTitle = recommendations.remoteByPublicId.get(
      recommended.publicId,
    );
    if (remoteTitle) {
      remoteNavigation.open(remoteTitle);
      return;
    }
    push({
      pathname: "/item/[id]",
      params: { id: recommended.publicId },
    });
  };
  const longPressRecommendation = (recommended: ItemCard) => {
    const remoteTitle = recommendations.remoteByPublicId.get(
      recommended.publicId,
    );
    if (remoteTitle) {
      remoteActions(recommended, {
        play: () => remoteNavigation.play(remoteTitle),
        onChanged: recommendations.retry,
      });
      return;
    }
    titleActions(recommended, {
      play: () =>
        push({
          pathname: "/item/[id]",
          params: { id: recommended.publicId },
        }),
      onChanged: recommendations.retry,
    });
  };
  return (
    <MoreLikeThis
      items={recommendations.items}
      api={api}
      loading={recommendations.loading || !enabled}
      error={recommendations.error}
      retry={recommendations.retry}
      onSelect={openRecommendation}
      onLongPress={longPressRecommendation}
    />
  );
}
