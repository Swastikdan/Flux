/// Episodes card on a series page: season picker plus one row per episode with
/// play, watched, and clear-progress controls.
import { useNavigate } from "@tanstack/react-router";
import {
  CircleCheck as CheckCircle2,
  Circle,
  Download,
  Play,
  Bin2 as Trash2,
} from "@keyline-icons/react";
import { ListBox, Select } from "@heroui/react";
import type { TitleDetail } from "@/client";
import { ArtworkImage } from "@/components/artwork-image";
import { cx } from "@/lib/cx";
import type { TitleWatchMutations } from "@/components/title/use-title-watch";
import { getApiBase } from "@/server-config";

type Episode = NonNullable<TitleDetail["episodes"]>[number];

const SEASON_TABS_MAX = 6;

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

/** Seasons switch with tabs up to `SEASON_TABS_MAX`, then with a select. */
export function TitleEpisodes({
  seasonList,
  selectedSeason,
  setSelectedSeason,
  filteredEpisodes,
  activeEpisode,
  watchMutation,
  clearWatchMutation,
  onDownloadSeason,
}: TitleWatchMutations & {
  seasonList: Array<{ number: number; name?: string }>;
  selectedSeason: number;
  setSelectedSeason: (season: number) => void;
  filteredEpisodes: Episode[];
  activeEpisode: Episode | null;
  onDownloadSeason?: () => void;
}) {
  const navigate = useNavigate();
  const hasDownloadableEpisodes = filteredEpisodes.some((ep) => Boolean(ep.fileId));

  return (
    <section className="rounded-xl border border-border bg-surface overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-3">
          <h2 className="font-sans text-lg font-bold tracking-[-0.03em] text-foreground">
            Episodes
          </h2>
          {hasDownloadableEpisodes && onDownloadSeason && (
            <button
              type="button"
              onClick={onDownloadSeason}
              title={`Download Season ${selectedSeason}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface-secondary/70 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-surface-secondary"
            >
              <Download size={13} aria-hidden />
              <span>Download season</span>
            </button>
          )}
        </div>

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
                {isNext && (
                  <span
                    aria-hidden
                    className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent"
                  />
                )}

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
                  <ArtworkImage
                    src={ep.poster ?? ep.backdrop}
                    kind="thumb"
                    alt=""
                    sizes="(min-width: 640px) 144px, (min-width: 420px) 128px, 120px"
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-300 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:group-hover:scale-[1.05]"
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-muted">
                        <Play size={16} aria-hidden />
                      </div>
                    }
                  />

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
                  <h3
                    title={displayTitle}
                    className={cx(
                      "line-clamp-2 [overflow-wrap:anywhere] text-[12.5px] font-semibold text-foreground sm:text-[13.5px]",
                      played && "text-foreground/65",
                    )}
                  >
                    {displayTitle}
                  </h3>
                  <p className="mt-1 text-[10.5px] text-muted">
                    Season {seasonNum}, Episode {epNum}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 self-center pr-0.5">
                  {ep.fileId && (
                    <a
                      href={`${getApiBase()}/api/download/${ep.fileId}`}
                      download=""
                      aria-label={`Download ${displayTitle}`}
                      title="Download episode"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted/70 transition-[background-color,color,transform] duration-150 hover:bg-surface-secondary hover:text-foreground active:scale-95"
                    >
                      <Download size={14} />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => watchMutation.mutate({ itemId: ep.id, played: !played })}
                    disabled={watchMutation.isPending}
                    aria-label={
                      played ? `Mark ${displayTitle} unwatched` : `Mark ${displayTitle} watched`
                    }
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
  );
}
