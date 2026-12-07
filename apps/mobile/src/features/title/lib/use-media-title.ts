import { useMemo, useSyncExternalStore } from "react";
import { useClient } from "@/core/client/client-provider";
import { localLibrary } from "@/core/library/local-runtime";
import type {
  ItemCard,
  LocalCatalog,
  TitleDetail,
} from "@/core/library/catalog-api";
import {
  peekLocalDetail,
  peekTitlePreview,
  pendingLocalDetail,
  rememberLocalDetail,
} from "@/core/library/title-prefetch";
import { useResource } from "@/core/resources/use-resource";
import {
  certificationFor,
  fetchDetail,
  peekDetail,
  type RemoteDetail,
  type RemoteMediaType,
} from "@/features/remote/lib/tmdb";
import { remotePublicId, toItemCard } from "@/features/remote/lib/view";

export type MediaTitleInput =
  | { source: "local"; id: string | number }
  | {
      source: "remote";
      mediaType: RemoteMediaType;
      tmdbId: number;
      fallbackName?: string;
    };

export interface MediaTitle {
  /** Normalized detail for either source. Offline-only fields are null online. */
  detail: TitleDetail | null;
  remoteDetail: RemoteDetail | null;
  item: ItemCard | null;
  /** The card the user tapped, so the loading shell can paint instantly. */
  preview: ItemCard | null;
  mediaType: RemoteMediaType | null;
  tmdbId: number | null;
  isOffline: boolean;
  /** A downloaded copy exists, so this page will render the offline view. */
  hasLocalCopy: boolean;
  loading: boolean;
  remoteLoading: boolean;
  error: string | null;
  retry: () => void;
}

function remoteDetailToTitleDetail(
  remote: RemoteDetail,
  fallbackName: string | undefined,
  region: string,
): TitleDetail {
  const certification = certificationFor(remote, region);
  const card = toItemCard(
    { ...remote, certification },
    remote.runtime,
  );
  const item: ItemCard = {
    ...card,
    name:
      card.name === "Untitled" && fallbackName ? fallbackName : card.name,
    logo: remote.logo,
  };
  return {
    item,
    logo: remote.logo,
    metadata: {
      overview: remote.overview || null,
      tagline: remote.tagline,
      runtime: remote.runtime,
      rating: remote.rating,
      certification,
      genres: remote.genres,
    },
    cast: remote.cast.map((member, index) => ({
      id: index,
      name: member.name,
      character: member.character,
      photo: member.photo,
    })),
    trailer: remote.trailer,
    seasons: remote.seasons.map((season, index) => ({
      id: index,
      number: season.number,
      name: season.name,
      poster: season.poster,
    })),
    episodes: [],
    file: null,
    tmdbType: remote.mediaType,
    unmatched: false,
    matchReason: null,
  };
}

/**
 * Resolves local and online title inputs into one shape. A downloaded copy
 * always wins, so every screen renders the offline title page when it exists.
 */
const subscribeLibrary = (listener: () => void) =>
  localLibrary.subscribe(listener);
const libraryVersion = () => localLibrary.version;

export function useMediaTitle(
  input: MediaTitleInput,
  api: LocalCatalog,
  onlineEnabled: boolean,
): MediaTitle {
  const { preferences } = useClient();
  const region = preferences.familyRegion || "US";
  const localId = input.source === "local" ? input.id : null;
  const remoteInput = input.source === "remote" ? input : null;
  const fallbackName = remoteInput?.fallbackName;
  const inputMediaType = remoteInput?.mediaType;
  const inputTmdbId = remoteInput?.tmdbId;
  // A finished download can be imported while an online title page is open.
  // Subscribe to the local library so the page converts to the offline view
  // without requiring a navigation or remount.
  const libraryRevision = useSyncExternalStore(
    subscribeLibrary,
    libraryVersion,
    libraryVersion,
  );
  const localMatch = useMemo(() => {
    // The revision is intentionally read so a library import invalidates this
    // lookup and converts an open online title page to its offline copy.
    void libraryRevision;
    if (!inputMediaType || inputTmdbId == null) return null;
    return (
      api.titleByTmdb(`${inputMediaType}:${inputTmdbId}`) ?? null
    );
  }, [api, inputMediaType, inputTmdbId, libraryRevision]);

  const resolvedLocalId = localId ?? localMatch?.publicId;
  const local = useResource(
    (signal) =>
      resolvedLocalId != null
        ? (pendingLocalDetail(api, resolvedLocalId) ?? api.detail(resolvedLocalId, signal)).then((detail) => {
            if (!signal.aborted) rememberLocalDetail(api, resolvedLocalId, detail);
            return detail;
          })
        : Promise.resolve(null),
    [api, resolvedLocalId],
    "media-title-local",
    () => resolvedLocalId != null
      ? peekLocalDetail(api, resolvedLocalId) ?? api.readDetail?.(resolvedLocalId)
      : null,
  );

  const localDetail = local.value;
  const localMediaType: RemoteMediaType | null = localDetail
    ? localDetail.tmdbType === "tv" || localDetail.item.kind === "series"
      ? "tv"
      : "movie"
    : null;
  const tmdbId = localDetail?.item.tmdbId ?? remoteInput?.tmdbId ?? null;
  const mediaType = localMediaType ?? remoteInput?.mediaType ?? null;
  // Local titles with a TMDB match still fetch remote detail so the season
  // list and episode counts can use the full catalog instead of only what is
  // downloaded on this device. A failure never blocks the local detail.
  const remoteEnabled =
    onlineEnabled &&
    tmdbId != null &&
    mediaType != null;

  const remote = useResource(
    (signal) =>
      remoteEnabled && tmdbId != null && mediaType != null
        ? fetchDetail(mediaType, tmdbId, signal)
        : Promise.resolve(null),
    [remoteEnabled, mediaType, tmdbId],
    "media-title-remote",
    () =>
      remoteEnabled && tmdbId != null && mediaType != null
        ? peekDetail(mediaType, tmdbId)
        : null,
  );

  const localPending = resolvedLocalId != null && local.loading && !localDetail;
  const loading = !localDetail && (
    localPending || Boolean(remoteInput && remote.loading && !remote.value && !localMatch)
  );
  const error = localDetail ? null : local.error ?? remote.error;

  const detail = useMemo(() => {
    if (localDetail) return localDetail;
    return remote.value
      ? remoteDetailToTitleDetail(remote.value, fallbackName, region)
      : null;
  }, [fallbackName, localDetail, region, remote.value]);

  const preview = useMemo(() => {
    if (input.source === "local") return peekTitlePreview(input.id);
    if (input.mediaType == null || input.tmdbId == null) return null;
    return peekTitlePreview(remotePublicId(input.mediaType, input.tmdbId));
  }, [input]);

  return {
    detail,
    remoteDetail: remote.value,
    item: detail?.item ?? null,
    preview,
    mediaType,
    tmdbId,
    isOffline: Boolean(localDetail),
    hasLocalCopy: localId != null || Boolean(localMatch),
    loading,
    remoteLoading: remote.loading,
    error,
    retry: () => {
      local.retry();
      remote.retry();
    },
  };
}
