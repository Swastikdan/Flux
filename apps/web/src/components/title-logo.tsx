/// Title artwork logo for the dark heroes, with the name for screen readers.
/// Falls back to the text title when the logo is missing, fails to load, or is
/// too dark to read on the scrim.
import { useState, type ReactNode } from "react";
import { LoadingImage } from "@/components/loading-image";

const MIN_BRIGHTNESS = 70;

/** Average brightness of the visible pixels is too low for a dark backdrop. */
function isTooDark(image: HTMLImageElement): boolean {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 32;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let brightness = 0;
    let coverage = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]!;
      brightness += Math.max(data[i]!, data[i + 1]!, data[i + 2]!) * alpha;
      coverage += alpha;
    }
    return coverage > 0 && brightness / coverage < MIN_BRIGHTNESS;
  } catch {
    // Pixels from another origin cannot be read; keep the logo.
    return false;
  }
}

export function TitleLogo({
  src,
  name,
  className,
  children,
}: {
  src: string | null | undefined;
  name: string;
  className?: string;
  /** The text title shown instead of an unusable logo. */
  children: ReactNode;
}) {
  const [rejectedSrc, setRejectedSrc] = useState<string | null>(null);
  if (!src || rejectedSrc === src) return children;
  return (
    <>
      <h1 className="sr-only">{name}</h1>
      <LoadingImage
        src={src}
        shimmer={false}
        alt=""
        onLoad={(event) => {
          if (isTooDark(event.currentTarget)) setRejectedSrc(src);
        }}
        onError={() => setRejectedSrc(src)}
        className={className}
      />
    </>
  );
}
