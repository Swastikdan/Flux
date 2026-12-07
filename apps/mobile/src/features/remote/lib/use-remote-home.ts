import { useRouter, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useClient } from "@/core/client/client-provider";
import { familyMaxAge } from "@/core/content/audience";
import { useHiddenTitles } from "@/core/content/hidden-titles";
import { isReleased } from "@/core/content/release";
import type { ItemCard } from "@/core/library/catalog-api";
import type { OpenTitle } from "@/features/catalog/types";
import { useRemoteProgress, remoteWatch } from "@/features/remote/lib/remote-progress";
import { prefetchDetails, prefetchImages } from "@/features/remote/lib/prefetch";
import {
  fetchDetail,
  fetchHome,
  peekDetail,
  peekHome,
  remoteOptionsKey,
  type RemoteCatalogOptions,
  type RemoteDetail,
  type RemoteHome,
  type RemoteTitle,
} from "@/features/remote/lib/tmdb";
import { useRemoteNavigation } from "@/features/remote/lib/use-remote-navigation";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import {
  parseRemotePublicId,
  remotePublicId,
  titleIndex,
  toItemCard,
} from "@/features/remote/lib/view";

/**
 * Loads the online catalog and adapts it to the local card/row shape so the
 * Home and Search screens can reuse the local components unchanged. Home is
 * the only online screen that refreshes on open: saved rows paint first, then
 * the network response replaces them.
 */
export function useRemoteHome(enabled = true) {
  const { api, preferences } = useClient();
  const { isHidden } = useHiddenTitles();
  const router = useRouter();
  const navigation = useRemoteNavigation();
  const focused = useIsFocused();
  const remoteProgress = useRemoteProgress(focused);
  const familyOptions = useMemo<RemoteCatalogOptions>(
    () => ({
      maxAge: familyMaxAge(preferences.familyLevel),
      blockUnrated: preferences.familyBlockUnrated,
      region: preferences.familyRegion,
    }),
    [
      preferences.familyBlockUnrated,
      preferences.familyLevel,
      preferences.familyRegion,
    ],
  );
  const familyKey = remoteOptionsKey(familyOptions);
  const key = `${enabled}:${familyKey}:${preferences.source}`;
  function initial() {
    const value = enabled ? peekHome(familyKey) : null;
    return { key, value, loading: enabled && !value, error: null as string | null };
  }
  const [state, setState] = useState(initial);
  const [revision, setRevision] = useState(0);
  let current = state;
  if (state.key !== key) {
    current = initial();
    setState(current);
  }
  const { value: home, loading, error } = current;
  const retry = useCallback(() => {
    setState((previous) => previous.error ? { ...previous, error: null } : previous);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !focused) return;
    let live = true;
    const controller = new AbortController();
    const publish = (home: RemoteHome) => {
      if (!live) return;
      setState((previous) => previous.key === key
        ? { key, value: home, loading: false, error: null }
        : previous);
    };
    // Home always refreshes; the title screens never do a blocking refresh.
    void fetchHome(controller.signal, familyOptions, publish)
      .then(publish)
      .catch((reason) => {
        if (!live || controller.signal.aborted) return;
        setState((previous) => previous.key === key
          ? {
              ...previous,
              loading: false,
              error: reason instanceof Error ? reason.message : "Could not load online titles.",
            }
          : previous);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [enabled, familyOptions, focused, key, revision]);

  const data = useMemo(
    () => ({
      value: home,
      loading: enabled && loading,
      error: enabled ? error : null,
      retry,
    }),
    [enabled, error, home, loading, retry],
  );

  useEffect(() => {
    if (!enabled || !focused || !home) return;
    const controller = new AbortController();
    const urls: (string | null | undefined)[] = [
      home.featured?.backdrop,
      home.featured?.poster,
    ];
    for (const row of home.rows.slice(0, 4)) {
      for (const title of row.items.slice(0, 6)) {
        urls.push(title.poster, title.backdrop);
      }
    }
    prefetchImages(urls, 24, controller.signal);
    prefetchDetails(
      [
        home.featured,
        ...home.rows
          .slice(0, 4)
          .flatMap((row) => row.items.slice(0, 3)),
      ].filter((title): title is RemoteTitle => Boolean(title)),
      8,
      false,
      controller.signal,
    );
    return () => controller.abort();
  }, [enabled, focused, home]);
  const isLocalTitle = useCallback(
    (title: RemoteTitle) => Boolean(api.titleByTmdb(`${title.mediaType}:${title.tmdbId}`)),
    [api],
  );
  const visibleTitle = useCallback(
    (title: RemoteTitle) =>
      isReleased(title.releaseDate) &&
      !isHidden(remotePublicId(title.mediaType, title.tmdbId)),
    [isHidden],
  );
  const lookup = useMemo(() => {
    const titles: RemoteTitle[] = home?.rows.flatMap((row) => row.items) ?? [];
    if (home?.featured) titles.unshift(home.featured);
    return titleIndex(titles.filter(visibleTitle));
  }, [home, visibleTitle]);

  const carousel = useMemo(() => {
    if (!home) return [] as RemoteTitle[];
    const list: RemoteTitle[] = [];
    if (home.featured && !isLocalTitle(home.featured) && visibleTitle(home.featured))
      list.push(home.featured);
    for (const row of home.rows) {
      for (const title of row.items) {
        if (list.length >= 5) break;
        if (isLocalTitle(title) || !visibleTitle(title)) continue;
        if (
          list.some(
            (entry) =>
              entry.tmdbId === title.tmdbId &&
              entry.mediaType === title.mediaType,
          )
        )
          continue;
        list.push(title);
      }
      if (list.length >= 5) break;
    }
    return list;
  }, [home, isLocalTitle, visibleTitle]);

  // The hero shows TMDB title art (logo) and genres, which are only present on
  // the detail response. Warm every carousel slide and keep the resolved
  // details in state so each slide fills in as soon as its detail arrives.
  const [carouselDetails, setCarouselDetails] = useState(
    () => new Map<string, RemoteDetail>(),
  );
  const carouselKeys = carousel.map(({ mediaType, tmdbId }) => `${mediaType}:${tmdbId}`).join(",");
  const currentCarousel = useEventCallback(() => carousel);
  useEffect(() => {
    if (!enabled || !focused) return;
    let live = true;
    const controller = new AbortController();
    const keys = new Set(carouselKeys.split(","));
    for (const { mediaType, tmdbId } of currentCarousel()) {
      const key = `${mediaType}:${tmdbId}`;
      void fetchDetail(mediaType, tmdbId, controller.signal)
        .then((detail) => {
          if (!live) return;
          setCarouselDetails((previous) => {
            const current = new Map([...previous].filter(([entry]) => keys.has(entry)));
            if (current.size === previous.size && previous.get(key) === detail) return previous;
            return current.set(key, detail);
          });
        })
        .catch(() => {});
    }
    return () => {
      live = false;
      controller.abort();
    };
  }, [enabled, focused, carouselKeys, currentCarousel]);

  const carouselItems = useMemo(
    () => {
      void remoteProgress;
      return carousel.map((title) => {
        const key = `${title.mediaType}:${title.tmdbId}`;
        const detail =
          carouselDetails.get(key) ??
          peekDetail(title.mediaType, title.tmdbId);
        const card = toItemCard(
          detail?.genres.length
            ? { ...title, genres: detail.genres }
            : title,
          detail?.runtime,
          remoteWatch(title.mediaType, title.tmdbId),
        );
        return detail?.logo ? { ...card, logo: detail.logo } : card;
      });
    },
    [carousel, carouselDetails, remoteProgress],
  );

  const rows = useMemo(
    () => {
      void remoteProgress;
      return (home?.rows ?? [])
        .map((row) => ({
          ...row,
          items: row.items
            .filter((title) => !isLocalTitle(title) && visibleTitle(title))
            .map((title) =>
              toItemCard(
                title,
                undefined,
                remoteWatch(title.mediaType, title.tmdbId),
              ),
            ),
        }))
        .filter((row) => row.items.length > 0);
    },
    [home, isLocalTitle, remoteProgress, visibleTitle],
  );

  const open: OpenTitle = useCallback(
    (id) => {
      const publicId = String(id);
      const title = lookup.get(publicId);
      if (title) {
        const local = api.titleByTmdb(`${title.mediaType}:${title.tmdbId}`);
        if (local) {
          router.push({
            pathname: "/item/[id]",
            params: { id: local.publicId },
          });
          return;
        }
        navigation.open(title);
        return;
      }
      const parsed = parseRemotePublicId(publicId);
      if (parsed) {
        navigation.open({
          tmdbId: parsed.tmdbId,
          mediaType: parsed.mediaType,
          title: "",
          year: null,
          poster: null,
          backdrop: null,
          overview: "",
          rating: null,
          genres: [],
          releaseDate: null,
          certification: null,
        });
      }
    },
    [api, lookup, navigation, router],
  );

  const play = useCallback(
    (item: ItemCard) => {
      const title = lookup.get(item.publicId);
      if (title) navigation.play(title);
    },
    [lookup, navigation],
  );

  return { data, home, carouselItems, rows, open, play };
}
