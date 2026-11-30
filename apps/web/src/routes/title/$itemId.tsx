/// Title Detail (PRD 10.3): movie & series detail, seasons, episodes, trailer,
/// playability specs, cast & fix match.
import { useState, useEffect } from "react";
import { createFileRoute, useParams, useNavigate, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Play,
  Video,
  CheckCircle2,
  Circle,
  Wrench,
  RotateCw,
  RotateCcw,
  Sparkles,
  ArrowLeft,
  Trash2,
  Bookmark,
  Star,
  MoreHorizontal,
  ChevronRight,
  Users,
  HardDrive,
  EyeOff,
  FolderHeart,
  Download,
  Captions,
} from "lucide-react";
import { queries } from "@/queries";
import { api, type TitleDetail } from "@/client";
import { Button, Dropdown, ListBox, Modal, Select } from "@heroui/react";
import { TrailerModal } from "@/components/trailer-modal";
import { FixMatchModal } from "@/components/fix-match-modal";
import { CollectionPicker } from "@/components/collection-picker";
import { SubtitleSearchModal } from "@/components/subtitle-search-modal";
import { Row } from "@/components/row";
import { Page } from "@/components/page";
import { RowSkeleton } from "@/components/skeletons";
import { State } from "@/components/state";
import { ArtworkImage } from "@/components/artwork-image";
import { cx } from "@/lib/cx";
import { artworkUrl } from "@/lib/artwork-url";
import { useItemFlags } from "@/lib/use-item-flags";
import { LoadingImage } from "@/components/loading-image";

// Capabilities do not change during a session; probing once keeps hover
// prefetches free of layout work.

/**
 * Episodes are stored as `S01E01 · Real Name` once TMDB hydration completes.
 * Strip redundant season/episode numbering so headers don't repeat (e.g. S1 • E1 – Real Name).
 */
function episodeDisplayTitle(name: string, episodeNumber: number): string {
  if (!name) return `Episode ${episodeNumber}`;
  const stripped = name
    .replace(/^(?:S\d+E\d+|E\d+|\d+x\d+|Episode\s+\d+|Ep\.?\s*\d+)\s*[·\-:–—]\s*/i, "")
    .replace(/^(?:S\d+E\d+|E\d+|\d+x\d+)\s+/i, "")
    .trim();
  if (stripped && !/^(?:S\d+E\d+|E\d+|\d+x\d+)$/i.test(stripped)) {
    return stripped;
  }
  return `Episode ${episodeNumber}`;
}

const CAST_PREVIEW_COUNT = 12;
const SEASON_TABS_MAX = 6;

/**
 * Mirrors `DetailView`: the rounded hero with genres, logo, meta line,
 * rating, three overview lines and the action buttons along its bottom, then
 * the Top cast card and the "More like this" shelf.
 */
function TitleSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <section className="hero-shell flex min-h-[30rem] flex-col sm:min-h-[34rem] lg:min-h-[35rem]">
        <div className="skeleton absolute inset-0 !rounded-none" />
        <div className="relative z-10 flex flex-1 flex-col justify-end gap-8 p-5 sm:p-8 lg:p-11">
          <div className="min-w-0 max-w-[44rem]">
            <div className="mb-3.5 flex flex-wrap gap-2">
              <div className="skeleton h-7 w-16 rounded-full" />
              <div className="skeleton h-7 w-20 rounded-full" />
              <div className="skeleton h-7 w-[4.5rem] rounded-full" />
            </div>
            <div className="skeleton mb-4 h-16 w-[280px] max-w-full rounded-lg sm:h-24 sm:w-[380px]" />
            <div className="flex h-4 items-center">
              <div className="skeleton h-3 w-56 rounded" />
            </div>
            <div className="mt-3 flex h-5 items-center">
              <div className="skeleton h-3 w-44 rounded" />
            </div>
            <div className="mt-4 max-w-[42rem] space-y-[0.55rem]">
              <div className="skeleton h-3 w-full rounded" />
              <div className="skeleton h-3 w-[94%] rounded" />
              <div className="skeleton h-3 w-[62%] rounded" />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <div className="skeleton h-11 w-[6.5rem] rounded-full" />
              <div className="skeleton h-11 w-[6rem] rounded-full" />
              <div className="ml-1 flex items-center gap-1.5">
                {[0, 1, 2, 3].map((icon) => (
                  <div key={icon} className="skeleton h-11 w-11 rounded-full" />
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="space-y-8">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface">
          <div className="flex items-center gap-2 px-4 py-3.5">
            <div className="skeleton h-3.5 w-3.5 rounded" />
            <div className="skeleton h-3 w-16 rounded" />
          </div>
          <div className="grid gap-1 p-1.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="flex min-w-0 items-center gap-2.5 rounded-lg p-1.5">
                <div className="skeleton h-9 w-9 shrink-0 rounded-md" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="skeleton h-2.5 w-3/5 rounded" />
                  <div className="skeleton h-2 w-2/5 rounded" />
                </div>
              </div>
            ))}
          </div>
        </section>
        <RowSkeleton wide titleWidth="w-36" count={6} />
      </div>
    </div>
  );
}

function TitleRoute() {
  const { itemId } = useParams({ from: Route.id });
  const queryId = /^\d+$/.test(itemId) ? Number(itemId) : itemId;
  const { data, isLoading, isError, refetch } = useQuery(queries.title(queryId));

  if (isLoading) {
    return (
      <Page className="pt-3 sm:pt-4">
        <TitleSkeleton />
      </Page>
    );
  }

  if (isError || !data) {
    return (
      <Page>
        <State
          title="Title not found"
          body="The requested title could not be loaded from Flux."
          action={
            <Link to="/">
              <Button>Back to Home</Button>
            </Link>
          }
        />
      </Page>
    );
  }

  return (
    <Page className="pt-3 sm:pt-4">
      <DetailView detail={data} queryId={queryId} onRefresh={() => refetch()} />
    </Page>
  );
}

export const Route = createFileRoute("/title/$itemId")({ component: TitleRoute });

function DetailView({
  detail,
  queryId,
  onRefresh,
}: {
  detail: TitleDetail;
  queryId: number | string;
  onRefresh: () => void;
}) {
  const { item, metadata, cast, trailer, extras, seasons, episodes, file, logo, unmatched, matchReason } = detail;
  const extraVideos = extras ?? [];
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [extraVideo, setExtraVideo] = useState<{ key: string; name: string } | null>(null);
  const [fixMatchOpen, setFixMatchOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const similar = useQuery(queries.similar(item.id));

  const seasonList = seasons && seasons.length > 0
    ? seasons
    : [{ id: 1, number: 1, name: "Season 1", poster: null }];

  const [selectedSeason, setSelectedSeason] = useState<number>(seasonList[0].number);
  const [castExpanded, setCastExpanded] = useState(false);

  useEffect(() => {
    if (seasonList.length > 0 && !seasonList.some((s) => s.number === selectedSeason)) {
      setSelectedSeason(seasonList[0].number);
    }
  }, [seasonList, selectedSeason]);

  // Watch state mutations. `setWatched` can mark *and* unmark; clearing removes
  // the row so the title drops out of Continue Watching entirely.
  const invalidateWatch = () => {
    queryClient.invalidateQueries({ queryKey: ["title", queryId] });
    queryClient.invalidateQueries({ queryKey: ["home"] });
    queryClient.invalidateQueries({ queryKey: ["items"] });
  };

  const watchMutation = useMutation({
    mutationFn: (vars: { itemId: number; played: boolean }) => api.setWatched(vars.itemId, vars.played),
    onSuccess: invalidateWatch,
  });

  const clearWatchMutation = useMutation({
    mutationFn: (targetId: number) => api.clearWatch(targetId),
    onSuccess: invalidateWatch,
  });

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshItem(item.id),
    onSuccess: () => {
      onRefresh();
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTitle(item.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      await navigate({ to: "/" });
    },
  });

  const filteredEpisodes = episodes
    ? episodes.filter((ep) => {
        if (ep.seasonNumber != null) {
          return ep.seasonNumber === selectedSeason;
        }
        return selectedSeason === 1;
      })
    : [];

  const activeEpisode = item.kind === "series" && episodes && episodes.length > 0
    ? (filteredEpisodes.find((e) => !e.watch?.played) ?? filteredEpisodes[0] ?? episodes[0])
    : null;

  const activeWatch = activeEpisode ? activeEpisode.watch : item.watch;
  const isPlayed = !!activeWatch?.played;
  const resumePos = activeWatch?.position ?? 0;
  const hasResume = resumePos > 15 && !isPlayed;
  const {
    flags,
    toggleWatchlist,
    toggleFavorite,
    setRating,
    setHidden,
  } = useItemFlags(item);
  const inWatchlist = flags.watchlist;
  const isFavorite = flags.favorite;

  const displayRuntime = activeEpisode?.runtime || metadata?.runtime || null;
  const displayCert = metadata?.certification || null;
  const displayGenres = (metadata?.genres ?? []).slice(0, 3);
  // The hero describes the title, not whichever episode happens to be next.
  const displayOverview = metadata?.overview || item.overview || activeEpisode?.overview || null;
  const rating = item.rating ?? metadata?.rating ?? null;

  const primaryFileId = (() => {
    if (item.kind === "series" && episodes && episodes.length > 0) {
      const targetEp = filteredEpisodes.find((e) => !e.watch?.played)
        ?? filteredEpisodes[0]
        ?? episodes[0];
      return targetEp?.fileId ?? targetEp?.id ?? null;
    }
    return file?.fileId ?? item.fileId ?? null;
  })();

  const handlePrimaryPlay = () => {
    if (primaryFileId) {
      navigate({ to: "/watch/$fileId", params: { fileId: String(primaryFileId) }, state: { playerFromTitle: true } });
    }
  };

  return (
    <div className="space-y-8">
      <section className="hero-shell flex min-h-[30rem] flex-col sm:min-h-[34rem] lg:min-h-[35rem]">
        <ArtworkImage
          src={item.backdrop ?? item.poster}
          kind="backdrop"
          sizes="(min-width: 1696px) 1696px, 100vw"
          alt=""
          fetchPriority="high"
          loading="eager"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover object-[center_24%] sm:object-[center_28%]"
        />

        <div className="relative z-10 flex flex-1 flex-col justify-between gap-8 p-5 sm:p-8 lg:p-11">
          <div className="flex flex-wrap items-center gap-2.5">
            {item.kind === "episode" && item.parentId && (
              <Link
                to="/title/$itemId"
                params={{ itemId: item.parentPublicId ?? String(item.parentId) }}
                className="hero-secondary hero-secondary--compact"
              >
                <ArrowLeft size={12} aria-hidden />
                Back to {item.parentTitle || "Series"}
              </Link>
            )}
            {unmatched && item.kind !== "episode" && (
              <div className="flex items-center gap-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-1.5 text-[11px] text-warning-soft-foreground backdrop-blur-md">
                <Sparkles size={13} className="shrink-0" aria-hidden />
                <span>
                  Not identified yet{matchReason ? `: ${matchReason}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setFixMatchOpen(true)}
                  className="ml-auto rounded border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white transition-colors hover:bg-white/20"
                >
                  Fix match
                </button>
              </div>
            )}
          </div>

          <div className="flex items-end gap-6 lg:gap-8">
            <div className="hero-copy min-w-0 flex-1">
              {displayGenres.length > 0 && (
                <div className="mb-3.5 flex flex-wrap gap-2" aria-label="Genres">
                  {displayGenres.map((genre) => (
                    <span
                      key={genre}
                      className="inline-flex h-7 items-center rounded-full border border-[var(--cinema-glass-line)] bg-[var(--cinema-glass)] px-3 text-[0.6875rem] font-semibold tracking-[0.01em] text-[rgba(247,248,248,0.88)] backdrop-blur-[12px]"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              )}
              {logo ? (
                <>
                  <h1 className="sr-only">{item.name}</h1>
                  <LoadingImage
                    src={logo}
                    shimmer={false}
                    alt=""
                    className="mb-4 max-h-16 max-w-[280px] object-contain object-left drop-shadow-[0_4px_30px_rgba(0,0,0,0.55)] sm:max-h-24 sm:max-w-[380px]"
                  />
                </>
              ) : (
                <h1 className="display-title mb-3 max-w-[18ch] text-[2.5rem] text-white [text-shadow:0_3px_26px_rgba(0,0,0,0.42)] sm:text-5xl lg:text-[3.75rem]">
                  {item.name}
                </h1>
              )}

              <div className="flex flex-wrap items-center gap-[0.55rem] text-xs font-medium text-[color-mix(in_oklab,var(--snow)_72%,transparent)]">
                {item.year && <span>{item.year}</span>}
                {displayRuntime != null && (
                  <>
                    <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]" />
                    <span>{displayRuntime} min</span>
                  </>
                )}
                {displayCert && (
                  <>
                    <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]" />
                    <span>{displayCert}</span>
                  </>
                )}
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]" />
                <span>{item.kind === "series" ? "TV Show" : "Movie"}</span>
              </div>

              {rating != null && (
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex items-center gap-0.5" aria-hidden>
                    {[0, 1, 2, 3, 4].map((index) => (
                      <Star
                        key={index}
                        size={15}
                        strokeWidth={1.4}
                        fill={index < Math.round((rating / 10) * 5) ? "currentColor" : "none"}
                        className={index < Math.round((rating / 10) * 5) ? "text-warning" : "text-white/35"}
                      />
                    ))}
                  </span>
                  <span className="text-[11px] font-medium text-white/65">
                    Average rating <strong className="font-semibold text-white">{(rating / 2).toFixed(1)}</strong> / 5
                  </span>
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[11px] font-medium text-white/55">
                  Your rating
                </span>
                <span className="flex items-center gap-0.5" role="group" aria-label="Rate this title">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const selected = (flags.rating ?? 0) >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(flags.rating === star ? null : star)}
                        aria-label={`${selected ? "Remove" : "Set"} ${star}-star rating`}
                        title={`${star} star${star === 1 ? "" : "s"}`}
                        className="rounded p-0.5 text-warning transition-transform active:scale-90"
                      >
                        <Star
                          size={15}
                          strokeWidth={1.5}
                          fill={selected ? "currentColor" : "none"}
                          className={selected ? "" : "text-white/35"}
                        />
                      </button>
                    );
                  })}
                </span>
                {flags.rating != null && (
                  <button
                    type="button"
                    onClick={() => setRating(null)}
                    className="text-[10px] font-semibold text-white/45 underline underline-offset-2 hover:text-white/75"
                  >
                    Clear
                  </button>
                )}
              </div>

              {displayOverview && (
                <p className="mt-4 max-w-[42rem] text-[13px] leading-relaxed text-white/75 line-clamp-3 sm:text-sm">
                  {displayOverview}
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handlePrimaryPlay}
                  disabled={!primaryFileId}
                  className="hero-primary disabled:opacity-60"
                >
                  {hasResume ? <Play size={18} fill="currentColor" aria-hidden /> : isPlayed ? <RotateCcw size={18} aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
                  {hasResume ? "Resume" : isPlayed ? "Watch again" : "Play"}
                </button>

                {trailer && (
                  <button type="button" onClick={() => setTrailerOpen(true)} className="hero-secondary">
                    <Video size={18} aria-hidden />
                    Trailer
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => watchMutation.mutate({ itemId: activeEpisode?.id ?? item.id, played: !isPlayed })}
                    disabled={watchMutation.isPending || clearWatchMutation.isPending}
                    aria-label={isPlayed ? "Mark as unwatched" : "Mark as watched"}
                    title={isPlayed ? "Mark as unwatched" : "Mark as watched"}
                    data-selected={isPlayed || undefined}
                    className="hero-icon"
                  >
                    {isPlayed ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                  </button>

                  <button
                    type="button"
                    onClick={toggleWatchlist}
                    aria-label={inWatchlist ? "Remove from watchlist" : "Add to watchlist"}
                    title={inWatchlist ? "Remove from watchlist" : "Add to watchlist"}
                    data-selected={inWatchlist || undefined}
                    className="hero-icon"
                  >
                    <Bookmark size={18} fill={inWatchlist ? "currentColor" : "none"} />
                  </button>

                  <button
                    type="button"
                    onClick={toggleFavorite}
                    aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
                    title={isFavorite ? "Remove from favorites" : "Add to favorites"}
                    data-selected={isFavorite || undefined}
                    className="hero-icon"
                  >
                    <Star size={18} fill={isFavorite ? "currentColor" : "none"} />
                  </button>

                  <Dropdown>
                    <Dropdown.Trigger aria-label="More options" className="hero-icon">
                      <MoreHorizontal size={18} />
                    </Dropdown.Trigger>
                    <Dropdown.Popover placement="bottom start">
                      <Dropdown.Menu
                        onAction={(key) => {
                          if (key === "fix-match") setFixMatchOpen(true);
                          else if (key === "collection") setCollectionOpen(true);
                          else if (key === "subtitles") setSubtitleOpen(true);
                          else if (key === "refresh") refreshMutation.mutate();
                          else if (key === "download" && file?.fileId) {
                            const anchor = document.createElement("a");
                            anchor.href = `/api/download/${file.fileId}`;
                            anchor.download = "";
                            anchor.click();
                          } else if (key === "clear-watch") clearWatchMutation.mutate(item.id);
                          else if (key === "hide") {
                            setHidden(true);
                            void navigate({ to: "/" });
                          } else if (key === "delete") setDeleteOpen(true);
                        }}
                      >
                        {item.kind !== "episode" && (
                          <Dropdown.Item id="fix-match" textValue="Fix TMDB match">
                            <Wrench size={14} className="shrink-0 text-muted" />
                            <span>Fix TMDB match</span>
                          </Dropdown.Item>
                        )}
                        {item.kind !== "episode" && (
                          <Dropdown.Item id="collection" textValue="Add to collection">
                            <FolderHeart size={14} className="shrink-0 text-muted" />
                            <span>Add to collection</span>
                          </Dropdown.Item>
                        )}
                        {file?.fileId && (
                          <Dropdown.Item id="subtitles" textValue="Find subtitles">
                            <Captions size={14} className="shrink-0 text-muted" />
                            <span>Find subtitles</span>
                          </Dropdown.Item>
                        )}
                        <Dropdown.Item
                          id="refresh"
                          textValue="Refresh metadata"
                          isDisabled={refreshMutation.isPending || unmatched}
                        >
                          <RotateCw size={14} className={cx("shrink-0 text-muted", refreshMutation.isPending && "animate-spin")} />
                          <span>Refresh metadata</span>
                        </Dropdown.Item>
                        {item.kind !== "series" && file?.fileId && (
                          <Dropdown.Item id="download" textValue="Download original">
                            <Download size={14} className="shrink-0 text-muted" />
                            <span>Download original</span>
                          </Dropdown.Item>
                        )}
                        {item.watch && (
                          <Dropdown.Item
                            id="clear-watch"
                            textValue="Clear watch progress"
                            isDisabled={clearWatchMutation.isPending}
                          >
                            <Trash2 size={14} className="shrink-0 text-danger-soft-foreground" />
                            <span>Clear watch progress</span>
                          </Dropdown.Item>
                        )}
                        {item.kind !== "episode" && (
                          <Dropdown.Item id="hide" textValue="Hide from library">
                            <EyeOff size={14} className="shrink-0 text-muted" />
                            <span>Hide from library</span>
                          </Dropdown.Item>
                        )}
                        <Dropdown.Section>
                          <Dropdown.Item id="delete" textValue="Remove title and files" className="text-danger-soft-foreground">
                            <Trash2 size={14} className="shrink-0" />
                            <span>Remove title and files</span>
                          </Dropdown.Item>
                        </Dropdown.Section>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                </div>
              </div>

              {refreshMutation.isError && (
                <p className="mt-3 text-xs text-danger-soft-foreground">{refreshMutation.error.message}</p>
              )}
              {refreshMutation.isSuccess && (
                <p className="mt-3 text-xs text-success-soft-foreground">Metadata refreshed from TMDB.</p>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="space-y-8">
        {item.kind === "series" && (
          <section className="rounded-xl border border-border bg-surface overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
              <h2 className="font-sans text-lg font-bold tracking-[-0.03em] text-foreground">
                Episodes
              </h2>

              {seasonList.length > SEASON_TABS_MAX && (
                <Select
                  aria-label="Season"
                  selectedKey={String(selectedSeason)}
                  onSelectionChange={(key) => setSelectedSeason(Number(key))}
                  className="w-44 shrink-0"
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {seasonList.map((season) => (
                        <ListBox.Item
                          key={season.number}
                          id={String(season.number)}
                          textValue={season.name || `Season ${season.number}`}
                        >
                          {season.name || `Season ${season.number}`}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              )}

              {seasonList.length > 1 && seasonList.length <= SEASON_TABS_MAX && (
                <div className="segmented max-w-full overflow-x-auto" role="group" aria-label="Season">
                  {seasonList.map((season) => (
                    <button
                      key={season.number}
                      type="button"
                      aria-pressed={season.number === selectedSeason}
                      data-active={season.number === selectedSeason || undefined}
                      onClick={() => setSelectedSeason(season.number)}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {season.name || `Season ${season.number}`}
                    </button>
                  ))}
                </div>
              )}
            </header>

            {filteredEpisodes.length > 0 ? (
              <div className="px-2 py-1 sm:px-3">
                {filteredEpisodes.map((ep, idx) => {
                  const epNum = ep.episodeNumber ?? idx + 1;
                  const displayTitle = episodeDisplayTitle(ep.name, epNum);
                  const targetFileId = ep.fileId ?? ep.id;
                  const played = !!ep.watch?.played;
                  const hasWatch = !!ep.watch;
                  const seasonNum = ep.seasonNumber ?? selectedSeason;
                  const isNext = activeEpisode?.id === ep.id && !played;

                  return (
                    <div
                      key={ep.id}
                      data-episode-art
                      data-poster={ep.poster ?? undefined}
                      data-backdrop={ep.backdrop ?? undefined}
                      className={cx(
                        "group relative flex w-full items-center gap-2 rounded-lg py-1.5 pl-1 pr-1 transition-colors duration-150 sm:gap-3 sm:pl-2",
                        isNext ? "bg-surface-secondary/55" : "hover:bg-surface-secondary/40",
                      )}
                    >
                      {isNext && <span aria-hidden className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent" />}

                      <button
                        type="button"
                        onClick={() => {
                          if (!targetFileId) return;
                          navigate({
                            to: "/watch/$fileId",
                            params: { fileId: String(targetFileId) },
                            state: { playerFromTitle: true },
                          });
                        }}
                        aria-label={played ? `Play ${displayTitle} again` : `Play ${displayTitle}`}
                        className="relative aspect-video w-[7.5rem] shrink-0 overflow-hidden rounded-md border border-border/50 bg-surface-secondary focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 min-[420px]:w-32 sm:w-36"
                      >
                        {ep.poster || ep.backdrop ? (
                          <ArtworkImage
                            src={ep.poster ?? ep.backdrop}
                            kind="thumb"
                            alt=""
                            sizes="(min-width: 640px) 144px, (min-width: 420px) 128px, 120px"
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform duration-300 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:group-hover:scale-[1.05]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-muted">
                            <Play size={16} aria-hidden />
                          </div>
                        )}

                        <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black shadow-md">
                            <Play size={13} className="ml-0.5" fill="currentColor" />
                          </span>
                        </span>

                        {ep.watch && ep.watch.percent > 0 && (
                          <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/55" aria-hidden>
                            <span
                              className="block h-full bg-accent"
                              style={{ width: `${Math.min(100, Math.max(2, ep.watch.percent))}%` }}
                            />
                          </span>
                        )}
                      </button>

                      <div className="min-w-0 flex-1 py-0.5">
                        <h3 className={cx("truncate text-[12.5px] font-semibold text-foreground sm:text-[13.5px]", played && "text-foreground/65")}>
                          {displayTitle}
                        </h3>
                        <p className="mt-1 text-[10.5px] text-muted">
                          Season {seasonNum}, Episode {epNum}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5 self-center pr-0.5">
                        <button
                          type="button"
                          onClick={() => watchMutation.mutate({ itemId: ep.id, played: !played })}
                          disabled={watchMutation.isPending}
                          aria-label={played ? `Mark ${displayTitle} unwatched` : `Mark ${displayTitle} watched`}
                          title={played ? "Mark unwatched" : "Mark watched"}
                          className={cx(
                            "inline-flex h-8 w-8 items-center justify-center rounded-md transition-[background-color,color,transform] duration-150 active:scale-95 disabled:opacity-50",
                            played
                              ? "text-accent hover:bg-accent/10"
                              : "text-muted/60 hover:bg-surface-secondary hover:text-foreground",
                          )}
                        >
                          {played ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                        </button>
                        {hasWatch && (
                          <button
                            type="button"
                            onClick={() => clearWatchMutation.mutate(ep.id)}
                            disabled={clearWatchMutation.isPending}
                            aria-label={`Remove progress for ${displayTitle}`}
                            title="Remove progress"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted/60 transition-[background-color,color,transform] duration-150 hover:bg-danger/10 hover:text-danger-soft-foreground active:scale-95 disabled:opacity-50"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="px-5 py-8 text-sm text-muted">
                No individual episode records indexed for this season yet.
              </p>
            )}
          </section>
        )}

        {(cast?.length || (item.kind !== "series" && file)) && (
          <div
            className={cx(
              "grid items-stretch gap-8",
              item.kind !== "series" && file && cast?.length && "xl:grid-cols-[minmax(0,1fr)_20.5rem] xl:gap-10",
            )}
          >
            {cast && cast.length > 0 && (
            <section className="min-w-0 rounded-xl border border-border bg-surface overflow-hidden">
              <header className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <Users size={13} className="text-muted" aria-hidden />
                  <h2 className="text-[12px] font-bold tracking-[-0.01em] text-foreground">Top cast</h2>
                </div>
                {cast.length > CAST_PREVIEW_COUNT && (
                  <button
                    type="button"
                    onClick={() => setCastExpanded((v) => !v)}
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
                  >
                    {castExpanded ? "Show less" : `View all (${cast.length})`}
                  </button>
                )}
              </header>

              <ul className="grid gap-1 p-1.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {(castExpanded ? cast : cast.slice(0, CAST_PREVIEW_COUNT)).map((c) => (
                  <li key={c.id}>
                    <Link
                      to="/person/$personId"
                      params={{ personId: String(c.id) }}
                      className="group flex min-w-0 items-center gap-2.5 rounded-lg p-1.5 transition-colors hover:bg-surface-secondary/60"
                    >
                      <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md bg-surface-secondary">
                        {c.photo ? (
                          <LoadingImage
                            src={artworkUrl(c.photo)}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[11px] font-bold text-muted">
                            {c.name[0]}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11.5px] font-semibold text-foreground">{c.name}</p>
                        {c.character && <p className="truncate text-[10px] text-muted">{c.character}</p>}
                      </div>
                      <ChevronRight size={12} className="shrink-0 text-muted/0 transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-muted/70" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {item.kind !== "series" && file && (
            <section className="rounded-xl border border-border bg-surface p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <HardDrive size={13} className="text-muted" aria-hidden />
                <h2 className="text-[12px] font-bold tracking-[-0.01em] text-foreground">Details</h2>
              </div>

              <dl className="mt-3 text-[11.5px]">
                {file.width && file.height && (
                  <DetailRow
                    label="Resolution"
                    value={file.height >= 2160 ? "4K UHD" : file.height >= 1080 ? "1080p" : `${file.width}×${file.height}`}
                  />
                )}
                {file.videoCodec && (
                  <DetailRow label="Video" value={`${file.videoCodec.toUpperCase()}${file.videoProfile ? ` · ${file.videoProfile}` : ""}`} />
                )}
                {file.container && <DetailRow label="Container" value={file.container.toUpperCase()} />}
                {file.audio && file.audio.length > 0 && (
                  <DetailRow
                    label="Audio"
                    value={file.audio.map((a) => [a.codec.toUpperCase(), a.language].filter(Boolean).join(" · ")).join(", ")}
                  />
                )}
                {file.subtitleCount ? <DetailRow label="Subtitles" value={`${file.subtitleCount} tracks`} /> : null}
                {file.size ? <DetailRow label="File size" value={`${(file.size / (1024 * 1024 * 1024)).toFixed(2)} GB`} /> : null}
                {file.duration ? <DetailRow label="Duration" value={`${Math.round(file.duration / 60)} min`} /> : null}
              </dl>
            </section>
          )}
          </div>
        )}
        {similar.data && similar.data.items.length > 0 && (
          <Row title="More like this" items={similar.data.items} wide />
        )}

        {extraVideos.length > 0 && (
          <section className="rounded-xl border border-border bg-surface overflow-hidden">
            <header className="px-4 py-3.5 sm:px-5">
              <h2 className="font-sans text-lg font-bold tracking-[-0.03em] text-foreground">
                More videos
              </h2>
            </header>
            <div className="flex flex-wrap gap-2 p-3 sm:p-4">
              {extraVideos.map((extra) => (
                <button
                  key={`${extra.provider}-${extra.key}`}
                  type="button"
                  onClick={() => setExtraVideo({ key: extra.key, name: extra.name })}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-secondary/50 px-3 py-2 text-[11.5px] font-semibold text-foreground transition-colors hover:bg-surface-secondary"
                >
                  <Video size={13} className="text-muted" aria-hidden />
                  <span className="max-w-56 truncate">{extra.name}</span>
                  <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-muted">
                    {extra.type}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

      </div>


      <TrailerModal
        open={trailerOpen || extraVideo !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTrailerOpen(false);
            setExtraVideo(null);
          }
        }}
        trailerKey={extraVideo?.key ?? trailer?.key ?? null}
        title={extraVideo?.name ?? item.name}
      />

      <CollectionPicker
        item={item}
        open={collectionOpen}
        onOpenChange={setCollectionOpen}
      />

      {file?.fileId && (
        <SubtitleSearchModal
          fileId={file.fileId}
          title={item.name}
          open={subtitleOpen}
          onOpenChange={setSubtitleOpen}
        />
      )}

      <FixMatchModal
        open={fixMatchOpen}
        onOpenChange={setFixMatchOpen}
        itemId={item.id}
        initialTitle={item.name}
        initialYear={item.year}
        kind={item.kind}
        currentTmdbId={item.tmdbId}
      />

      <Modal isOpen={deleteOpen} onOpenChange={setDeleteOpen}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="w-[min(94vw,520px)]">
              <Modal.Header>
                <Modal.Heading>Remove “{item.name}” and its video files?</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <p className="text-sm leading-relaxed text-muted">
                  The original video files move to the system Trash and the title is removed from Flux. If the
                  recycle bin is disabled in server settings, they are deleted permanently instead.
                  {item.kind === "series" ? " The files for its episodes are removed too." : ""}
                </p>
                {deleteMutation.isError && (
                  <p role="alert" className="mt-3 text-sm text-danger-soft-foreground">{deleteMutation.error.message}</p>
                )}
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2">
                <Button variant="ghost" onPress={() => setDeleteOpen(false)} isDisabled={deleteMutation.isPending}>
                  Cancel
                </Button>
                <Button variant="danger" onPress={() => deleteMutation.mutate()} isDisabled={deleteMutation.isPending}>
                  {deleteMutation.isPending ? "Removing…" : "Remove title and files"}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right font-medium text-foreground">{value}</dd>
    </div>
  );
}
