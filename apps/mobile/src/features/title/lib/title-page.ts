/**
 * Pure decisions for a title page: which tabs it shows and whether playback
 * is blocked (Kids & Family restriction or an unreleased online title).
 */
import type { Preferences } from "@/core/client/preferences";
import { familyAllows } from "@/core/content/audience";
import { isReleased, releaseLabel } from "@/core/content/release";
import type { TitleDetail } from "@/core/library/catalog-api";
import type { RemoteDetail } from "@/features/remote/lib/tmdb";

export type DetailTab = "episodes" | "more" | "details" | "collection";

/** Tabs in display order; Details appears only when another tab exists. */
export function titleTabs({
  hasEpisodes,
  canRecommend,
  hasCollection,
}: {
  hasEpisodes: boolean;
  canRecommend: boolean;
  hasCollection: boolean;
}): { key: DetailTab; label: string }[] {
  return [
    ...(hasEpisodes
      ? [{ key: "episodes" as const, label: "Episodes" }]
      : []),
    ...(canRecommend
      ? [{ key: "more" as const, label: "More Like This" }]
      : []),
    ...(hasEpisodes || canRecommend || hasCollection
      ? [{ key: "details" as const, label: "Details" }]
      : []),
    ...(hasCollection
      ? [{ key: "collection" as const, label: "Collection" }]
      : []),
  ];
}

/**
 * Kids & Family mode is enforced before any play route is reachable, and an
 * online title cannot play before its release date.
 */
export function titlePlaybackBlock({
  detail,
  remoteDetail,
  isOffline,
  preferences,
}: {
  detail: TitleDetail | null;
  remoteDetail: RemoteDetail | null;
  isOffline: boolean;
  preferences: Pick<Preferences, "familyLevel" | "familyBlockUnrated">;
}) {
  const maturityRestricted = !familyAllows(
    detail?.metadata?.certification,
    preferences.familyLevel,
    preferences.familyBlockUnrated,
  );
  const remoteUnreleased =
    !isOffline &&
    remoteDetail != null &&
    !isReleased(remoteDetail.releaseDate);
  const blocked = maturityRestricted || remoteUnreleased;
  const message = maturityRestricted
    ? "Kids & Family mode restricts this title. Change the mode in Settings → Kids & family."
    : `This title is not released yet${releaseLabel(remoteDetail?.releaseDate) ? ` · ${releaseLabel(remoteDetail?.releaseDate)}` : ""}. Playback will be available after release.`;
  return { blocked, message };
}
