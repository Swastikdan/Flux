/// Hero section of the title page: backdrop, back-to-series link, unmatched
/// banner, genres, logo or name, meta line, ratings, overview, and actions.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Sparkles, Star } from "@keyline-icons/react";
import type { TitleDetail } from "@/client";
import { ArtworkImage } from "@/components/artwork-image";
import { LoadingImage } from "@/components/loading-image";
import type { useItemFlags } from "@/lib/use-item-flags";

type Episode = NonNullable<TitleDetail["episodes"]>[number];

/** `actions` renders below the overview (see `TitleActions`). */
export function TitleHero({
  detail,
  activeEpisode,
  itemFlags,
  setFixMatchOpen,
  actions,
}: {
  detail: TitleDetail;
  activeEpisode: Episode | null;
  itemFlags: ReturnType<typeof useItemFlags>;
  setFixMatchOpen: (open: boolean) => void;
  actions: ReactNode;
}) {
  const { item, metadata, logo, unmatched, matchReason } = detail;
  const { flags, setRating } = itemFlags;
  const displayRuntime = activeEpisode?.runtime || metadata?.runtime || null;
  const displayCert = metadata?.certification || null;
  const displayGenres = (metadata?.genres ?? []).slice(0, 3);
  // The hero describes the title, not whichever episode happens to be next.
  const displayOverview = metadata?.overview || item.overview || activeEpisode?.overview || null;
  const rating = item.rating ?? metadata?.rating ?? null;

  return (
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
              <span>Not identified yet{matchReason ? `: ${matchReason}` : ""}</span>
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
                  <span
                    aria-hidden
                    className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]"
                  />
                  <span>{displayRuntime} min</span>
                </>
              )}
              {displayCert && (
                <>
                  <span
                    aria-hidden
                    className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]"
                  />
                  <span>{displayCert}</span>
                </>
              )}
              <span
                aria-hidden
                className="h-[3px] w-[3px] rounded-full bg-[color-mix(in_oklab,var(--snow)_36%,transparent)]"
              />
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
                      className={
                        index < Math.round((rating / 10) * 5) ? "text-warning" : "text-white/35"
                      }
                    />
                  ))}
                </span>
                <span className="text-[11px] font-medium text-white/65">
                  Average rating{" "}
                  <strong className="font-semibold text-white">{(rating / 2).toFixed(1)}</strong> /
                  5
                </span>
              </div>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[11px] font-medium text-white/55">Your rating</span>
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

            {actions}
          </div>
        </div>
      </div>
    </section>
  );
}
