/// Action row in the title hero: play/resume, trailer, watched, watchlist,
/// favorite, and the overflow menu (fix match, collections, subtitles,
/// refresh, download, clear progress, hide, remove).
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Captions,
  ChevronDown,
  CircleCheck as CheckCircle2,
  Circle,
  Download,
  Globe,
  EyeOff,
  Layers as FolderHeart,
  MoreHorizontal,
  Play,
  RotateCcw,
  RotateCw,
  Star,
  Bin2 as Trash2,
  Video,
  Wrench,
} from "@keyline-icons/react";
import { Dropdown } from "@heroui/react";
import { api, type TitleDetail } from "@/client";
import { cx } from "@/lib/cx";
import type { useItemFlags } from "@/lib/use-item-flags";
import type { TitleWatchMutations } from "@/components/title/use-title-watch";
import { triggerFileDownload } from "@/components/title/title-download-modal";

/** Titles with more parts than this list them in a menu. */
const MAX_PART_BUTTONS = 3;

type Episode = NonNullable<TitleDetail["episodes"]>[number];

export function TitleActions({
  detail,
  activeEpisode,
  isPlayed,
  hasResume,
  primaryFileId,
  handlePrimaryPlay,
  itemFlags,
  watchMutation,
  clearWatchMutation,
  onRefresh,
  setTrailerOpen,
  onWatchOnline,
  setFixMatchOpen,
  setCollectionOpen,
  setSubtitleOpen,
  setDeleteOpen,
  onDownloadSeries,
}: TitleWatchMutations & {
  detail: TitleDetail;
  activeEpisode: Episode | null;
  isPlayed: boolean;
  hasResume: boolean;
  primaryFileId: number | null;
  handlePrimaryPlay: () => void;
  itemFlags: ReturnType<typeof useItemFlags>;
  onRefresh: () => void;
  setTrailerOpen: (open: boolean) => void;
  onWatchOnline: (() => void) | null;
  setFixMatchOpen: (open: boolean) => void;
  setCollectionOpen: (open: boolean) => void;
  setSubtitleOpen: (open: boolean) => void;
  setDeleteOpen: (open: boolean) => void;
  onDownloadSeries?: () => void;
}) {
  const { item, trailer, file, unmatched, parts } = detail;
  const { flags, toggleWatchlist, toggleFavorite, setHidden } = itemFlags;
  const inWatchlist = flags.watchlist;
  const isFavorite = flags.favorite;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshItem(item.id),
    onSuccess: () => {
      onRefresh();
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });

  const playPart = (fileId: string) =>
    void navigate({
      to: "/watch/$fileId",
      params: { fileId },
      state: { playerFromTitle: true },
    });

  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handlePrimaryPlay}
          disabled={!primaryFileId}
          className="hero-primary disabled:opacity-60"
        >
          {hasResume ? (
            <Play size={18} fill="currentColor" aria-hidden />
          ) : isPlayed ? (
            <RotateCcw size={18} aria-hidden />
          ) : (
            <Play size={18} fill="currentColor" aria-hidden />
          )}
          {hasResume ? "Resume" : isPlayed ? "Watch again" : "Play"}
          {parts && parts.length > 1 && ` · Part ${parts[0].number}`}
        </button>

        {parts && parts.length > MAX_PART_BUTTONS && (
          <Dropdown>
            <Dropdown.Trigger className="hero-secondary">
              Parts
              <ChevronDown size={18} aria-hidden />
            </Dropdown.Trigger>
            <Dropdown.Popover placement="bottom start">
              <Dropdown.Menu onAction={(key) => playPart(String(key))}>
                {parts.slice(1).map((part) => (
                  <Dropdown.Item
                    key={part.fileId}
                    id={String(part.fileId)}
                    textValue={`Part ${part.number}`}
                  >
                    <Play size={14} className="shrink-0 text-muted" />
                    <span>Part {part.number}</span>
                  </Dropdown.Item>
                ))}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        )}

        {(parts && parts.length > MAX_PART_BUTTONS ? [] : parts)?.slice(1).map((part) => (
          <button
            key={part.fileId}
            type="button"
            className="hero-secondary"
            onClick={() => playPart(String(part.fileId))}
          >
            <Play size={18} fill="currentColor" aria-hidden />
            Part {part.number}
          </button>
        ))}

        {onWatchOnline && (
          <button type="button" onClick={onWatchOnline} className="hero-secondary">
            <Globe size={18} aria-hidden />
            Watch online
          </button>
        )}

        {trailer && (
          <button type="button" onClick={() => setTrailerOpen(true)} className="hero-secondary">
            <Video size={18} aria-hidden />
            Trailer
          </button>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              watchMutation.mutate({ itemId: activeEpisode?.id ?? item.id, played: !isPlayed })
            }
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
                    triggerFileDownload(file.fileId);
                  } else if (key === "download-series") {
                    onDownloadSeries?.();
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
                  <RotateCw
                    size={14}
                    className={cx(
                      "shrink-0 text-muted",
                      refreshMutation.isPending && "animate-spin",
                    )}
                  />
                  <span>Refresh metadata</span>
                </Dropdown.Item>
                {item.kind !== "series" && file?.fileId && (
                  <Dropdown.Item id="download" textValue="Download original">
                    <Download size={14} className="shrink-0 text-muted" />
                    <span>Download original</span>
                  </Dropdown.Item>
                )}
                {item.kind === "series" && onDownloadSeries && (
                  <Dropdown.Item id="download-series" textValue="Download season">
                    <Download size={14} className="shrink-0 text-muted" />
                    <span>Download season</span>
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
                  <Dropdown.Item
                    id="delete"
                    textValue="Remove title and files"
                    className="text-danger-soft-foreground"
                  >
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
    </>
  );
}
