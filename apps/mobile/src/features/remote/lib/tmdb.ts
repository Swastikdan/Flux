/// TMDB catalog for the online source.
///
/// The mobile app already has a TMDB token (bundled via `app.config.ts`), so
/// this talks to TMDB directly — no Flux server and no proxy in the middle.
/// Mapped responses are cached in SQLite (`flux-remote.db`) and mirrored in
/// memory, so screens open from disk and refresh quietly in the background.
/// Home is the only screen that refreshes on open.
///
/// This module is the public entry; the implementation is split into
/// `tmdb-types` (shapes and family options), `tmdb-client` (HTTP and list
/// mapping), `tmdb-detail` (detail mapping), `tmdb-home` (Home shelves) and
/// `tmdb-titles` (cached detail/season/recommendation/collection reads).

import { clearRequestCache } from "@/features/remote/lib/tmdb-client";
import { clearHomeCache } from "@/features/remote/lib/tmdb-home";
import { clearTitleCaches } from "@/features/remote/lib/tmdb-titles";

export * from "@/features/remote/lib/tmdb-types";
export { posterUrl } from "@/features/remote/lib/tmdb-client";
export {
  HOME_ROWS,
  fetchHome,
  fetchHomeRowPage,
  homeRowDefinition,
  loadCachedHome,
  peekHome,
} from "@/features/remote/lib/tmdb-home";
export {
  fetchCollection,
  fetchDetail,
  fetchEpisodeCalendar,
  fetchRecommendations,
  fetchSeason,
  peekCollection,
  peekDetail,
  peekSeason,
  searchTitles,
} from "@/features/remote/lib/tmdb-titles";

/** Drop every in-memory TMDB response and mapped catalog entry. */
export function clearCatalogCache() {
  clearRequestCache();
  clearTitleCaches();
  clearHomeCache();
}
