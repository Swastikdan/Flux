/// Plain `<img>` with the app's loading shimmer: the shimmer fills the
/// (positioned) parent until the whole image is downloaded and decoded, then
/// the image fades in at once. Use `ArtworkImage` for Flux artwork that needs
/// responsive sizes; this is for avatars, cast photos and other one-off images.
import type { ImgHTMLAttributes, ReactEventHandler } from "react";
import { cx } from "@/lib/cx";
import { useImageReady } from "@/lib/use-image-ready";

export interface LoadingImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string | null | undefined;
  /** Show the shimmer while loading. Off for logos and other cut-outs. */
  shimmer?: boolean;
  onError?: ReactEventHandler<HTMLImageElement>;
}

export function LoadingImage({
  src,
  shimmer = true,
  className,
  onError,
  alt = "",
  decoding = "async",
  ...rest
}: LoadingImageProps) {
  const image = useImageReady(src);
  if (!src) return null;
  return (
    <>
      {shimmer && !image.ready && !image.failed && <span aria-hidden className="image-shimmer" />}
      <img
        {...rest}
        ref={image.ref}
        src={src}
        alt={alt}
        decoding={decoding}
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
