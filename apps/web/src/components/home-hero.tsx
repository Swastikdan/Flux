/// Home featured carousel.
///
/// A full-bleed banner carries each slide: the TMDB title mark (or the title
/// itself when no logo exists), the facts, the synopsis, and the three icon
/// actions a viewer reaches for. The artwork is part of the page rather than a
/// card floating on it, the whole slide opens the title page, and the dots and
/// arrows stay secondary. Slides advance on their own, pause whenever the
/// pointer or keyboard is on the carousel, and can be stopped.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bookmark, ChevronLeft, ChevronRight, Info, Pause, Play, Star } from "@keyline-icons/react";
import { useTheme } from "@/lib/use-theme";
import { artworkUrl } from "@/lib/artwork-url";
import { cx } from "@/lib/cx";
import { useItemFlags } from "@/lib/use-item-flags";
import { ArtworkImage } from "@/components/artwork-image";
import type { ItemCard } from "@/client";
import { TitleLogo } from "@/components/title-logo";
import { clampPercent, formatRuntime } from "@/lib/format";

const ADVANCE_MS = 7000;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return reduced;
}

function slidePlayback(item: ItemCard) {
  const watch = item.playWatch ?? item.watch;
  const resuming = (watch?.percent ?? 0) > 0 && !watch?.played;
  const fileId = item.playFileId ?? item.fileId ?? null;
  const duration = watch?.duration || (item.runtime ? item.runtime * 60 : 0);
  // Remaining time only reads well when the length is known.
  const minutesLeft =
    resuming && watch && duration > watch.position
      ? Math.ceil((duration - watch.position) / 60)
      : null;
  // Same source as the remaining time, so the bar and the label agree.
  const percent = watch && duration > 0 ? (watch.position / duration) * 100 : 0;
  return { resuming, fileId, canPlay: fileId != null, percent, minutesLeft };
}

function HeroSlide({ item, light }: { item: ItemCard; light: boolean }) {
  const navigate = useNavigate();
  const backdrop = item.backdrop ?? item.poster;
  const logo = artworkUrl(item.logo);
  const { resuming, fileId, canPlay, percent, minutesLeft } = slidePlayback(item);
  const { flags, toggleWatchlist } = useItemFlags(item);
  const inWatchlist = flags.watchlist;

  const play = () => {
    if (!canPlay) {
      void navigate({ to: "/title/$itemId", params: { itemId: item.publicId } });
      return;
    }
    void navigate({
      to: "/watch/$fileId",
      params: { fileId: String(fileId) },
      state: { playerFromTitle: true },
    });
  };

  const playLabel = !canPlay ? "Details" : resuming ? "Continue watching" : "Play";

  return (
    <article className="relative h-full w-full shrink-0 overflow-hidden">
      {backdrop ? (
        <ArtworkImage
          src={backdrop}
          kind="backdrop"
          alt=""
          sizes="(min-width: 1696px) 1696px, 100vw"
          fetchPriority="high"
          loading="eager"
          decoding="async"
          className="hero-still absolute inset-0 h-full w-full object-cover object-[center_26%]"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,color-mix(in_oklab,var(--accent)_30%,transparent),transparent_64%)]"
        />
      )}

      <div aria-hidden className="hero-scrim" />

      {/* The banner is the link. Text and artwork stay quiet; the three
          controls sit above it and keep their own click targets. */}
      <Link
        to="/title/$itemId"
        params={{ itemId: item.publicId }}
        aria-label={`View ${item.name}`}
        className="absolute inset-0 z-[2] rounded-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/70"
      />

      <div className="pointer-events-none relative z-10 mx-auto flex h-full max-w-[var(--app-max)] flex-col justify-end px-[var(--app-gutter)] pb-20 pt-20 sm:pb-24 lg:pb-24">
        <div className="hero-copy min-w-0 max-w-[44rem]">
          {item.genres.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2" aria-label="Genres">
              {item.genres.slice(0, 3).map((genre) => (
                <span
                  key={genre}
                  title={genre}
                  className="inline-block h-7 max-w-full truncate rounded-full bg-foreground/10 px-3 text-[0.6875rem] leading-7 font-semibold text-foreground backdrop-blur-[12px]"
                >
                  {genre}
                </span>
              ))}
            </div>
          )}
          <TitleLogo
            src={light ? null : logo}
            name={item.name}
            className="mb-5 max-h-[4.5rem] max-w-[15rem] object-contain object-left drop-shadow-[0_4px_30px_rgba(0,0,0,0.55)] sm:max-h-[6.5rem] sm:max-w-[23rem] lg:max-h-[7.5rem] lg:max-w-[28rem]"
          >
            <h1 className="display-title mb-4 line-clamp-3 max-w-[18ch] text-[clamp(1.85rem,4vw,4rem)] text-foreground [overflow-wrap:anywhere]">
              {item.name}
            </h1>
          </TitleLogo>

          <div className="flex flex-wrap items-center gap-[0.55rem] text-xs font-medium text-foreground/75">
            {item.playSubtitle && (
              <span className="font-semibold text-foreground/92">{item.playSubtitle}</span>
            )}
            {item.playSubtitle && item.year && (
              <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-foreground/35" />
            )}
            {item.year && <span>{item.year}</span>}
            {item.rating != null && (
              <>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-foreground/35" />
                <span className="inline-flex items-center gap-1">
                  <Star
                    size={11}
                    fill="currentColor"
                    className="text-warning-soft-foreground"
                    aria-hidden
                  />
                  <strong className="font-semibold text-foreground">
                    {item.rating.toFixed(1)}
                  </strong>
                </span>
              </>
            )}
            {item.runtime != null && item.runtime > 0 && (
              <>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-foreground/35" />
                <span>{formatRuntime(item.runtime)}</span>
              </>
            )}
            <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-foreground/35" />
            <span>{item.kind === "series" ? "TV Show" : "Movie"}</span>
          </div>

          {item.overview && (
            <p className="mt-4 hidden max-w-[52ch] text-sm leading-relaxed text-foreground/80 lg:line-clamp-2">
              {item.overview}
            </p>
          )}

          <div className="pointer-events-auto mt-6 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                play();
              }}
              aria-label={canPlay ? `${playLabel} ${item.name}` : `Details for ${item.name}`}
              title={canPlay ? playLabel : "Details"}
              className="hero-primary"
            >
              <Play size={18} fill="currentColor" aria-hidden />
              {canPlay && minutesLeft != null ? (
                <>
                  <span aria-hidden className="hero-progress">
                    <span style={{ width: `${clampPercent(percent)}%` }} />
                  </span>
                  {formatRuntime(minutesLeft)} left
                </>
              ) : (
                playLabel
              )}
            </button>

            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void navigate({ to: "/title/$itemId", params: { itemId: item.publicId } });
              }}
              aria-label={`Details for ${item.name}`}
              title="Details"
              className="hero-icon"
            >
              <Info size={20} aria-hidden />
            </button>

            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toggleWatchlist();
              }}
              aria-label={inWatchlist ? "Remove from watchlist" : "Add to watchlist"}
              title={inWatchlist ? "Remove from watchlist" : "Add to watchlist"}
              data-selected={inWatchlist || undefined}
              className="hero-icon"
            >
              <Bookmark size={18} fill={inWatchlist ? "currentColor" : "none"} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export function HomeHero({ items }: { items: ItemCard[] }) {
  const { resolved } = useTheme();
  const count = items.length;
  const reducedMotion = usePrefersReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  // Any pointer or keyboard interaction buys a quiet window. This closes the
  // race where the carousel advanced between the pointer entering the hero and
  // React committing `hovered`, so a click could land on the next slide.
  const holdUntilRef = useRef(0);
  const hold = () => {
    holdUntilRef.current = Date.now() + ADVANCE_MS * 2;
  };
  // Track the slide by title instead of array index. Adding to the watchlist
  // refetches the home payload; even with a stable carousel list, an array
  // index would still point at whatever title now occupies that slot.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const activeIndex = activeKey ? items.findIndex((item) => item.publicId === activeKey) : -1;
  const active = activeIndex >= 0 ? activeIndex : 0;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);

  const paused = hovered || focused || userPaused || reducedMotion;

  useEffect(() => {
    if (count < 2 || paused) return;
    const timer = window.setInterval(() => {
      if (document.hidden || Date.now() < holdUntilRef.current) return;
      // The DOM is the source of truth here: state can lag one frame behind a
      // pointer that is already resting on a control, and advancing then would
      // swap the button under the click.
      if (sectionRef.current?.matches(":hover")) return;
      const focusedElement = document.activeElement;
      if (focusedElement && sectionRef.current?.contains(focusedElement)) return;
      const next = items[(active + 1) % count];
      if (next) setActiveKey(next.publicId);
    }, ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [active, count, items, paused]);

  if (!count) return null;

  const step = (direction: -1 | 1) => {
    const next = items[(active + direction + count) % count];
    if (next) setActiveKey(next.publicId);
  };

  return (
    <section
      ref={sectionRef}
      role="region"
      aria-roledescription="carousel"
      aria-label="Featured titles"
      data-paused={paused || undefined}
      onPointerDownCapture={hold}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => {
        hold();
        setFocused(true);
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocused(false);
      }}
      className="hero-shell hero-shell--bleed hero-carousel relative select-none"
    >
      <div className="relative h-full" aria-live={paused ? "polite" : "off"}>
        {items.map((item, index) => (
          <div
            key={item.publicId}
            className={cx(
              "absolute inset-0 h-full w-full transition-opacity duration-700 ease-out",
              index === active ? "opacity-100" : "pointer-events-none opacity-0",
            )}
            aria-hidden={index !== active}
            inert={index !== active}
          >
            <HeroSlide item={item} light={resolved === "light"} />
          </div>
        ))}
      </div>

      {count > 1 && (
        <>
          <div className="absolute inset-x-[var(--app-gutter)] bottom-7 z-20 flex items-center gap-1.5 sm:bottom-8">
            {!reducedMotion && (
              <button
                type="button"
                onClick={() => setUserPaused((value) => !value)}
                aria-label={userPaused ? "Start featured carousel" : "Pause featured carousel"}
                title={userPaused ? "Play" : "Pause"}
                className="mr-1 inline-flex h-7 w-7 items-center justify-center rounded-full bg-foreground/12 text-foreground/80 backdrop-blur-md transition-[background-color,color,transform] duration-150 hover:bg-foreground/22 hover:text-foreground active:scale-[0.94]"
              >
                {userPaused ? (
                  <Play size={11} fill="currentColor" aria-hidden />
                ) : (
                  <Pause size={11} fill="currentColor" aria-hidden />
                )}
              </button>
            )}
            {items.map((item, index) => (
              <button
                key={item.publicId}
                type="button"
                onClick={() => setActiveKey(item.publicId)}
                aria-label={`Show ${item.name}, slide ${index + 1} of ${count}`}
                aria-current={index === active ? "true" : undefined}
                className="group/dot flex h-6 items-center justify-center px-1"
              >
                <span
                  className={cx(
                    "block h-1.5 rounded-full transition-[width,background-color] duration-300",
                    index === active
                      ? "w-7 bg-foreground"
                      : "w-2.5 bg-foreground/35 group-hover/dot:bg-foreground/65",
                  )}
                />
              </button>
            ))}
            {/* Prev/next sit bottom-right with the dots, so the copy keeps the
                page's left edge without an arrow over it at any width. */}
            <div className="hero-arrows ml-auto hidden gap-2 sm:flex">
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label="Previous featured title"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-foreground/12 text-foreground/85 backdrop-blur-md transition-[background-color,color,transform] duration-200 hover:bg-foreground/22 hover:text-foreground active:scale-[0.94]"
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label="Next featured title"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-foreground/12 text-foreground/85 backdrop-blur-md transition-[background-color,color,transform] duration-200 hover:bg-foreground/22 hover:text-foreground active:scale-[0.94]"
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
