/// Artwork for the web/desktop UI.
///
/// The server stores TMDB's original image, but decoding a 4K backdrop for
/// every poster card would waste memory. This component hands the browser a
/// responsive `srcset` (so it downloads and decodes only the pixels the layout
/// needs, up to the true original). While the image loads, a shimmer fills the
/// positioned parent; the picture is revealed only once it has fully
/// downloaded and decoded, so it never paints in progressively.
import { useMemo, type CSSProperties, type ReactEventHandler, type ReactNode } from "react";
import { artworkUrl } from "@/lib/artwork-url";
import { cx } from "@/lib/cx";
import { useImageReady } from "@/lib/use-image-ready";

export type ArtworkKind = "poster" | "backdrop" | "thumb" | "logo";

/** Candidate widths for `srcset`; the server resizes from the local original. */
const WIDTHS: Record<ArtworkKind, number[]> = {
  poster: [342, 500, 780, 1000, 1280, 1600],
  backdrop: [780, 1280, 1600, 1920, 2400, 3200, 3840],
  thumb: [300, 500, 780, 1280],
  logo: [300, 500, 780, 1200],
};

/** Width descriptor for the full original, larger than every resized candidate. */
const ORIGINAL_DESCRIPTOR: Record<ArtworkKind, number> = {
  poster: 3000,
  backdrop: 5120,
  thumb: 2000,
  logo: 2400,
};

const DEFAULT_SIZES: Record<ArtworkKind, string> = {
  poster: "200px",
  backdrop: "100vw",
  thumb: "160px",
  logo: "320px",
};

function resizeUrl(url: URL, width: number | "original"): string {
  const next = new URL(url);
  next.searchParams.set("w", String(width));
  next.searchParams.delete("preview");
  return next.toString();
}

export interface ArtworkImageProps {
  /** API artwork path (for example `/api/images/12`) or an absolute URL. */
  src: string | null | undefined;
  kind: ArtworkKind;
  alt?: string;
  className?: string;
  /** Show the loading shimmer. Defaults to on for everything but logos. */
  shimmer?: boolean;
  sizes?: string;
  loading?: "eager" | "lazy";
  fetchPriority?: "high" | "low" | "auto";
  decoding?: "async" | "sync" | "auto";
  style?: CSSProperties;
  onError?: ReactEventHandler<HTMLImageElement>;
  /** Shown when there is no artwork or it fails to load. */
  fallback?: ReactNode;
}

export function ArtworkImage({
  src,
  kind,
  alt = "",
  className,
  shimmer,
  sizes,
  loading = "lazy",
  fetchPriority,
  decoding = "async",
  style,
  onError,
  fallback = null,
}: ArtworkImageProps) {
  const original = artworkUrl(src);
  const showShimmer = shimmer ?? kind !== "logo";

  const source = useMemo(() => {
    if (!original || typeof window === "undefined") return null;
    try {
      const url = new URL(original, window.location.origin);
      // Only Flux's own artwork route supports sizes.
      if (!url.pathname.includes("/api/images/")) return null;
      const widths = WIDTHS[kind];
      const candidates = widths.map((width) => `${resizeUrl(url, width)} ${width}w`);
      candidates.push(`${resizeUrl(url, "original")} ${ORIGINAL_DESCRIPTOR[kind]}w`);
      return {
        // Modern browsers pick from `srcset`; this is the fallback for clients
        // that ignore it, and still gives them a high-resolution image.
        src: resizeUrl(url, widths[widths.length - 1]!),
        srcSet: candidates.join(", "),
      };
    } catch {
      return null;
    }
  }, [original, kind]);

  const image = useImageReady(source?.src ?? original);

  if (!original || (image.failed && fallback)) return fallback;

  return (
    <>
      {showShimmer && !image.ready && !image.failed && (
        <span aria-hidden className="image-shimmer" />
      )}
      <img
        ref={image.ref}
        src={source?.src ?? original}
        srcSet={source?.srcSet}
        sizes={source ? (sizes ?? DEFAULT_SIZES[kind]) : undefined}
        alt={alt}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding={decoding}
        style={style}
        className={cx(className, "image-fade")}
        data-ready={image.ready || undefined}
        onLoad={image.onLoad}
        onError={(event) => {
          image.onError();
          onError?.(event);
        }}
      />
    </>
  );
}
