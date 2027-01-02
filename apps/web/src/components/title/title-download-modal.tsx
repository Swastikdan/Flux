/// Season and multi-episode download modal for series pages on the web app.
import { useEffect, useMemo, useState } from "react";
import { Check, Download } from "@keyline-icons/react";
import { Button, Modal } from "@heroui/react";
import type { TitleDetail } from "@/client";
import { cx } from "@/lib/cx";
import { getApiBase } from "@/server-config";

type Episode = NonNullable<TitleDetail["episodes"]>[number];

export function triggerFileDownload(fileId: number) {
  const anchor = document.createElement("a");
  anchor.href = `${getApiBase()}/api/download/${fileId}`;
  anchor.download = "";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function triggerBatchDownloads(fileIds: number[]) {
  fileIds.forEach((fileId, index) => {
    window.setTimeout(() => triggerFileDownload(fileId), index * 350);
  });
}

export function SeriesDownloadModal({
  title,
  seasons,
  initialSeason,
  episodes,
  open,
  onOpenChange,
}: {
  title: string;
  seasons: Array<{ number: number; name?: string }>;
  initialSeason: number;
  episodes: Episode[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [season, setSeason] = useState(initialSeason);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  useEffect(() => {
    if (open) {
      setSeason(initialSeason);
      setSelectedIds([]);
    }
  }, [open, initialSeason]);

  const seasonEpisodes = useMemo(
    () =>
      episodes.filter((ep) => {
        if (!ep.fileId) return false;
        return ep.seasonNumber != null ? ep.seasonNumber === season : season === 1;
      }),
    [episodes, season],
  );

  const downloadableIds = useMemo(
    () => seasonEpisodes.map((ep) => ep.fileId!).filter(Boolean),
    [seasonEpisodes],
  );

  const allSelected = downloadableIds.length > 0 && selectedIds.length === downloadableIds.length;

  const toggleEpisode = (fileId: number) => {
    setSelectedIds((current) =>
      current.includes(fileId) ? current.filter((id) => id !== fileId) : [...current, fileId],
    );
  };

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop>
        <Modal.Container>
          <Modal.Dialog className="w-[min(94vw,520px)]">
            <Modal.Header>
              <Modal.Heading>Download {title}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-4">
              {seasons.length > 1 && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Season">
                  {seasons.map((entry) => {
                    const active = entry.number === season;
                    return (
                      <button
                        key={entry.number}
                        type="button"
                        onClick={() => {
                          setSeason(entry.number);
                          setSelectedIds([]);
                        }}
                        className={cx(
                          "rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
                          active
                            ? "bg-foreground text-background"
                            : "bg-surface-secondary text-muted hover:text-foreground",
                        )}
                      >
                        {entry.name || `Season ${entry.number}`}
                      </button>
                    );
                  })}
                </div>
              )}

              {seasonEpisodes.length === 0 ? (
                <p className="text-sm text-muted">
                  No downloadable episode files available for Season {season}.
                </p>
              ) : (
                <>
                  <Button
                    variant="primary"
                    className="w-full"
                    onPress={() => {
                      triggerBatchDownloads(downloadableIds);
                      onOpenChange(false);
                    }}
                  >
                    <Download size={15} />
                    Download full Season {season} ({downloadableIds.length}{" "}
                    {downloadableIds.length === 1 ? "episode" : "episodes"})
                  </Button>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs font-medium text-muted">Or choose episodes</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds(allSelected ? [] : downloadableIds)}
                      className="text-xs font-semibold text-accent hover:underline"
                    >
                      {allSelected ? "Clear selection" : "Select all"}
                    </button>
                  </div>

                  <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
                    {seasonEpisodes.map((ep, idx) => {
                      const fileId = ep.fileId!;
                      const epNum = ep.episodeNumber ?? idx + 1;
                      const checked = selectedIds.includes(fileId);
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() => toggleEpisode(fileId)}
                          className={cx(
                            "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors",
                            checked
                              ? "bg-surface-secondary text-foreground"
                              : "hover:bg-surface-secondary/60 text-foreground/85",
                          )}
                        >
                          <span
                            className={cx(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                              checked
                                ? "border-accent bg-accent text-accent-foreground"
                                : "border-border bg-transparent",
                            )}
                          >
                            {checked && <Check size={11} strokeWidth={3} />}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            E{epNum} · {ep.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2">
              <Button variant="ghost" onPress={() => onOpenChange(false)}>
                Close
              </Button>
              {selectedIds.length > 0 && (
                <Button
                  variant="secondary"
                  onPress={() => {
                    triggerBatchDownloads(selectedIds);
                    onOpenChange(false);
                  }}
                >
                  <Download size={14} />
                  Download {selectedIds.length} selected
                </Button>
              )}
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
