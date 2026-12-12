/// Title detail page body: hero, episodes (series), cast and file details,
/// "More like this", extra videos, and the dialogs those open.
import { useState, useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Video } from "@keyline-icons/react";
import { queries } from "@/queries";
import type { TitleDetail } from "@/client";
import { TrailerModal } from "@/components/trailer-modal";
import { FixMatchModal } from "@/components/fix-match-modal";
import { CollectionPicker } from "@/components/collection-picker";
import { SubtitleSearchModal } from "@/components/subtitle-search-modal";
import { Row } from "@/components/row";
import { useItemFlags } from "@/lib/use-item-flags";
import { getPlaybackPreferences } from "@/lib/playback-preferences";
import { vidyEmbedUrl } from "@/lib/vidy";
import { TitleActions } from "@/components/title/title-actions";
import { TitleCastDetails } from "@/components/title/title-cast-details";
import { SeriesDownloadModal } from "@/components/title/title-download-modal";
import { TitleEpisodes } from "@/components/title/title-episodes";
import { TitleHero } from "@/components/title/title-hero";
import { TitleRemoveModal } from "@/components/title/title-remove-modal";
import { useTitleWatch } from "@/components/title/use-title-watch";

export function TitleDetailView({
  detail,
  queryId,
  onRefresh,
}: {
  detail: TitleDetail;
  queryId: number | string;
  onRefresh: () => void;
}) {
  const { item, cast, trailer, extras, seasons, episodes, file } = detail;
  const extraVideos = extras ?? [];
  const navigate = useNavigate();
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [extraVideo, setExtraVideo] = useState<{ key: string; name: string } | null>(null);
  const [fixMatchOpen, setFixMatchOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [onlineOpen, setOnlineOpen] = useState(false);
  const hasDownloadableEpisodes = Boolean(episodes?.some((ep) => Boolean(ep.fileId)));
  const similar = useQuery(queries.similar(item.id));

  const seasonList =
    seasons && seasons.length > 0
      ? seasons
      : [{ id: 1, number: 1, name: "Season 1", poster: null }];

  const [selectedSeason, setSelectedSeason] = useState<number>(seasonList[0].number);
  const [castExpanded, setCastExpanded] = useState(false);

  useEffect(() => {
    if (seasonList.length > 0 && !seasonList.some((s) => s.number === selectedSeason)) {
      setSelectedSeason(seasonList[0].number);
    }
  }, [seasonList, selectedSeason]);

  const { watchMutation, clearWatchMutation } = useTitleWatch(queryId);

  const filteredEpisodes = episodes
    ? episodes.filter((ep) => {
        if (ep.seasonNumber != null) {
          return ep.seasonNumber === selectedSeason;
        }
        return selectedSeason === 1;
      })
    : [];

  const activeEpisode =
    item.kind === "series" && episodes && episodes.length > 0
      ? (filteredEpisodes.find((e) => !e.watch?.played) ?? filteredEpisodes[0] ?? episodes[0])
      : null;

  const activeWatch = activeEpisode ? activeEpisode.watch : item.watch;
  const isPlayed = !!activeWatch?.played;
  const resumePos = activeWatch?.position ?? 0;
  const hasResume = resumePos > 15 && !isPlayed;
  const itemFlags = useItemFlags(item);

  const primaryFileId = (() => {
    if (item.kind === "series" && episodes && episodes.length > 0) {
      const targetEp =
        filteredEpisodes.find((e) => !e.watch?.played) ?? filteredEpisodes[0] ?? episodes[0];
      return targetEp?.fileId ?? targetEp?.id ?? null;
    }
    return file?.fileId ?? item.fileId ?? null;
  })();

  const handlePrimaryPlay = () => {
    if (primaryFileId) {
      navigate({
        to: "/watch/$fileId",
        params: { fileId: String(primaryFileId) },
        state: { playerFromTitle: true },
      });
    }
  };

  const onlineSrc =
    getPlaybackPreferences().online && item.tmdbId && item.kind !== "episode"
      ? vidyEmbedUrl({
          kind: item.kind === "series" ? "tv" : "movie",
          tmdbId: item.tmdbId,
          season: activeEpisode?.seasonNumber,
          episode: activeEpisode?.episodeNumber,
        })
      : null;

  return (
    <div className="space-y-8">
      <TitleHero
        detail={detail}
        activeEpisode={activeEpisode}
        itemFlags={itemFlags}
        setFixMatchOpen={setFixMatchOpen}
        actions={
          <TitleActions
            detail={detail}
            activeEpisode={activeEpisode}
            isPlayed={isPlayed}
            hasResume={hasResume}
            primaryFileId={primaryFileId}
            handlePrimaryPlay={handlePrimaryPlay}
            itemFlags={itemFlags}
            watchMutation={watchMutation}
            clearWatchMutation={clearWatchMutation}
            onRefresh={onRefresh}
            setTrailerOpen={setTrailerOpen}
            onWatchOnline={onlineSrc ? () => setOnlineOpen(true) : null}
            setFixMatchOpen={setFixMatchOpen}
            setCollectionOpen={setCollectionOpen}
            setSubtitleOpen={setSubtitleOpen}
            setDeleteOpen={setDeleteOpen}
            onDownloadSeries={hasDownloadableEpisodes ? () => setDownloadOpen(true) : undefined}
          />
        }
      />

      <div className="space-y-8">
        {item.kind === "series" && (
          <TitleEpisodes
            seasonList={seasonList}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            filteredEpisodes={filteredEpisodes}
            activeEpisode={activeEpisode}
            watchMutation={watchMutation}
            clearWatchMutation={clearWatchMutation}
            onDownloadSeason={() => setDownloadOpen(true)}
          />
        )}

        {(cast?.length || (item.kind !== "series" && file)) && (
          <TitleCastDetails
            item={item}
            cast={cast}
            file={file}
            castExpanded={castExpanded}
            setCastExpanded={setCastExpanded}
          />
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

      <TrailerModal
        open={onlineOpen}
        onOpenChange={setOnlineOpen}
        trailerKey={null}
        src={onlineSrc}
        title={item.name}
      />

      <CollectionPicker item={item} open={collectionOpen} onOpenChange={setCollectionOpen} />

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

      <TitleRemoveModal item={item} deleteOpen={deleteOpen} setDeleteOpen={setDeleteOpen} />

      {item.kind === "series" && episodes && (
        <SeriesDownloadModal
          title={item.name}
          seasons={seasonList}
          initialSeason={selectedSeason}
          episodes={episodes}
          open={downloadOpen}
          onOpenChange={setDownloadOpen}
        />
      )}
    </div>
  );
}
