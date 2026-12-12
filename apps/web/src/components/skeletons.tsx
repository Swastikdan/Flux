/// Loading placeholders that mirror the real components box for box.
///
/// Every skeleton here copies the sizes, gaps and paddings of the component it
/// stands in for, so the page does not jump when the data arrives.
import { cx } from "@/lib/cx";

/** Poster heights used by `Row` (portrait) at each breakpoint. */
export const ROW_POSTER_HEIGHT = "h-[11.5rem] sm:h-[13rem] md:h-[14.5rem] lg:h-[16rem]";
/** Landscape heights used by `Row` for Continue watching / Next up. */
export const ROW_WIDE_HEIGHT = "h-[7.5rem] sm:h-[9rem] md:h-[10.5rem] lg:h-[11.5rem]";

/** The title + year lines `Poster` draws under a portrait card. */
export function PosterCaptionSkeleton() {
  return (
    <div className="pt-2.5">
      <div className="flex h-[1.1rem] items-center">
        <div className="skeleton h-[0.7rem] w-4/5 rounded" />
      </div>
      <div className="mt-0.5 flex h-[15px] items-center">
        <div className="skeleton h-2 w-2/5 rounded" />
      </div>
    </div>
  );
}

/**
 * One `Poster`: the framed artwork plus, for portrait cards, the caption.
 * Pass the same size classes the real card gets (height in a row, nothing in
 * a grid, where it fills the column).
 */
export function PosterSkeleton({
  wide = false,
  className,
}: {
  wide?: boolean;
  className?: string;
}) {
  return (
    <div className={cx("min-w-0 shrink-0", wide ? "flex flex-col" : "inline-block align-top")}>
      <div
        className={cx(
          "skeleton",
          wide ? "aspect-video rounded-xl" : "aspect-[2/3] rounded-[calc(var(--radius)*1.35)]",
          !className && "w-full",
          className,
        )}
      />
      {!wide && <PosterCaptionSkeleton />}
    </div>
  );
}

/** A `Row` shelf: the 17/19px heading (and optional pill action), then cards. */
export function RowSkeleton({
  wide = false,
  action = false,
  count = 8,
  titleWidth = "w-44",
}: {
  wide?: boolean;
  action?: boolean;
  count?: number;
  titleWidth?: string;
}) {
  return (
    <section className="relative min-w-0 py-2" aria-hidden>
      <div className="mb-3.5 flex items-end justify-between gap-4">
        <div className="flex h-[1.6rem] items-center sm:h-[1.75rem]">
          <div className={cx("skeleton h-[1.05rem] rounded-md sm:h-[1.15rem]", titleWidth)} />
        </div>
        {action && <div className="skeleton h-[1.75rem] w-[4.75rem] rounded-full" />}
      </div>
      <div className="-mx-1 overflow-hidden">
        <div className="flex items-start gap-3 px-1 py-1.5 sm:gap-3.5">
          {Array.from({ length: count }, (_, index) => (
            <PosterSkeleton
              key={index}
              wide={wide}
              className={cx(
                wide ? "aspect-video" : "aspect-[2/3]",
                wide ? ROW_WIDE_HEIGHT : ROW_POSTER_HEIGHT,
              )}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * A responsive poster grid. `columns` must be the exact grid classes the
 * real list uses, so the placeholder breaks at the same widths.
 */
export function PosterGridSkeleton({
  columns,
  count = 12,
  className,
}: {
  columns: string;
  count?: number;
  className?: string;
}) {
  return (
    <div className={cx("grid", columns, className)} aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <PosterSkeleton key={index} />
      ))}
    </div>
  );
}

/** One `SearchResultCard`: wide still beside the eyebrow, title and overview. */
export function SearchResultSkeleton() {
  return (
    <div className="flex min-h-[6.25rem] items-stretch gap-3.5 overflow-hidden rounded-xl p-2">
      <div className="skeleton aspect-video w-[7.5rem] shrink-0 self-start rounded-lg sm:w-[9.5rem]" />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-1 pr-2">
        <div className="flex h-4 items-center">
          <div className="skeleton h-2.5 w-24 rounded" />
        </div>
        <div className="flex h-[1.3rem] items-center">
          <div className="skeleton h-3.5 w-3/5 rounded" />
        </div>
        <div className="flex h-[1.1rem] items-center">
          <div className="skeleton h-2.5 w-11/12 rounded" />
        </div>
        <div className="flex h-[1.1rem] items-center">
          <div className="skeleton h-2.5 w-2/3 rounded" />
        </div>
      </div>
    </div>
  );
}

/** The `SectionHeading` block: optional eyebrow, the 1.65/2.15rem title and
 * an optional description line. */
export function SectionHeadingSkeleton({
  eyebrow = false,
  description = false,
  action,
  titleWidth = "w-48",
  className,
}: {
  eyebrow?: boolean;
  description?: boolean;
  /** Width class of an action pill on the right, if the page has one. */
  action?: string;
  titleWidth?: string;
  className?: string;
}) {
  return (
    <div
      className={cx("flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}
      aria-hidden
    >
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-2 flex h-[0.86rem] items-center gap-2">
            <span className="h-px w-5 bg-accent/30" />
            <div className="skeleton h-2.5 w-20 rounded" />
          </div>
        )}
        <div className="flex h-[1.72rem] items-center sm:h-[2.24rem]">
          <div className={cx("skeleton h-[1.3rem] rounded-md sm:h-[1.7rem]", titleWidth)} />
        </div>
        {description && (
          <div className="mt-2 flex h-5 items-center">
            <div className="skeleton h-3 w-72 max-w-full rounded" />
          </div>
        )}
      </div>
      {action && <div className={cx("skeleton h-9 rounded-full", action)} />}
    </div>
  );
}

/**
 * The home carousel (`HomeHero`): a full-bleed banner pulled under the top
 * bar, genre pills, the logo, the meta line, the Play / Details / watchlist
 * buttons and the slide dots, all on the same gutter as the real slide.
 */
export function HomeHeroSkeleton() {
  return (
    <section
      aria-hidden
      className="hero-shell hero-shell--bleed hero-carousel relative !-mt-[3.25rem] h-[clamp(30rem,68vh,52rem)] select-none md:!-mt-[var(--app-topbar-height)]"
    >
      <div className="skeleton absolute inset-0 !rounded-none" />
      <div aria-hidden className="hero-scrim" />
      <div className="relative z-10 mx-auto flex h-full max-w-[var(--app-max)] flex-col justify-end px-[var(--app-gutter)] pb-20 pt-20 sm:pb-24 lg:pb-24">
        <div className="min-w-0 max-w-[44rem]">
          <div className="mb-4 flex flex-wrap gap-2">
            <div className="skeleton h-7 w-16 rounded-full" />
            <div className="skeleton h-7 w-20 rounded-full" />
            <div className="skeleton h-7 w-[4.5rem] rounded-full" />
          </div>
          <div className="skeleton mb-5 h-[4.5rem] w-[15rem] rounded-lg sm:h-[6.5rem] sm:w-[23rem] lg:h-[7.5rem] lg:w-[28rem]" />
          <div className="flex h-4 items-center">
            <div className="skeleton h-3 w-56 rounded" />
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <div className="skeleton h-11 w-[6.5rem] rounded-full" />
            <div className="skeleton h-11 w-[5.75rem] rounded-full" />
            <div className="skeleton h-11 w-11 rounded-full" />
          </div>
        </div>
      </div>
      <div className="absolute inset-x-[var(--app-gutter)] bottom-7 z-20 flex items-center gap-1.5 sm:bottom-8">
        <div className="skeleton mr-1 h-7 w-7 rounded-full" />
        <span className="flex h-6 items-center px-1">
          <span className="skeleton block h-1.5 w-7 rounded-full" />
        </span>
        {[0, 1, 2, 3].map((dot) => (
          <span key={dot} className="flex h-6 items-center px-1">
            <span className="skeleton block h-1.5 w-2.5 rounded-full" />
          </span>
        ))}
      </div>
    </section>
  );
}
