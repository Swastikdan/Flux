/// "Top cast" and file "Details" cards below the title hero.
import type { Dispatch, SetStateAction } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, HardDrive, Users } from "@keyline-icons/react";
import type { TitleDetail } from "@/client";
import { LoadingImage } from "@/components/loading-image";
import { cx } from "@/lib/cx";
import { artworkUrl } from "@/lib/artwork-url";
import { firstInitial, formatBytes, formatRuntime } from "@/lib/format";

const CAST_PREVIEW_COUNT = 12;

/** Cast preview (expandable past `CAST_PREVIEW_COUNT`) and, for non-series, file specs. */
export function TitleCastDetails({
  item,
  cast,
  file,
  castExpanded,
  setCastExpanded,
}: {
  item: TitleDetail["item"];
  cast: TitleDetail["cast"];
  file: TitleDetail["file"];
  castExpanded: boolean;
  setCastExpanded: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <div
      className={cx(
        "grid items-stretch gap-8",
        item.kind !== "series" &&
          file &&
          cast?.length &&
          "xl:grid-cols-[minmax(0,1fr)_20.5rem] xl:gap-10",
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
                {castExpanded ? "Show less" : `View all (${cast.length.toLocaleString()})`}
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
                    <LoadingImage
                      src={artworkUrl(c.photo)}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-[11px] font-bold text-muted">
                          {firstInitial(c.name)}
                        </div>
                      }
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      title={c.name}
                      className="truncate text-[11.5px] font-semibold text-foreground"
                    >
                      {c.name}
                    </p>
                    {c.character && (
                      <p className="truncate text-[10px] text-muted">{c.character}</p>
                    )}
                  </div>
                  <ChevronRight
                    size={12}
                    className="shrink-0 text-muted/0 transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-muted/70"
                  />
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
            <h2 className="text-[12px] font-bold tracking-[-0.01em] text-foreground">File details</h2>
          </div>

          <dl className="mt-3 text-[11.5px]">
            {file.width && file.height && (
              <DetailRow
                label="Resolution"
                value={
                  file.height >= 2160
                    ? "4K UHD"
                    : file.height >= 1080
                      ? "1080p"
                      : `${file.width}×${file.height}`
                }
              />
            )}
            {file.videoCodec && (
              <DetailRow
                label="Video"
                value={`${file.videoCodec.toUpperCase()}${file.videoProfile ? ` · ${file.videoProfile}` : ""}`}
              />
            )}
            {file.container && <DetailRow label="Container" value={file.container.toUpperCase()} />}
            {file.audio && file.audio.length > 0 && (
              <DetailRow
                label="Audio"
                value={file.audio
                  .map((a) => [a.codec.toUpperCase(), a.language].filter(Boolean).join(" · "))
                  .join(", ")}
              />
            )}
            {file.subtitleCount ? (
              <DetailRow
                label="Subtitles"
                value={`${file.subtitleCount.toLocaleString()} ${file.subtitleCount === 1 ? "track" : "tracks"}`}
              />
            ) : null}
            {file.size ? <DetailRow label="File size" value={formatBytes(file.size)} /> : null}
            {file.duration ? (
              <DetailRow label="Duration" value={formatRuntime(file.duration / 60)} />
            ) : null}
          </dl>
        </section>
      )}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-foreground [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
  );
}
