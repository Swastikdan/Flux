/**
 * useIsFullscreen — returns true while the window or document is in fullscreen mode.
 *
 * Supports:
 * 1. Media query (display-mode: fullscreen)
 * 2. HTML5 Fullscreen API (document.fullscreenElement / webkitFullscreenElement)
 */
import { useEffect, useState } from "react";

function checkDocumentFullscreen(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
  };
  if (doc.fullscreenElement || doc.webkitFullscreenElement) {
    return true;
  }
  if (typeof window !== "undefined") {
    if (window.matchMedia && window.matchMedia("(display-mode: fullscreen)").matches) {
      return true;
    }
  }
  return false;
}

export function useIsFullscreen(): boolean {
  const [documentFullscreen, setDocumentFullscreen] = useState(checkDocumentFullscreen);

  useEffect(() => {
    let isSubscribed = true;

    const update = () => {
      if (isSubscribed) setDocumentFullscreen(checkDocumentFullscreen());
    };

    const mediaQuery =
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(display-mode: fullscreen)")
        : null;

    if (mediaQuery?.addEventListener) {
      mediaQuery.addEventListener("change", update);
    }

    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);

    return () => {
      isSubscribed = false;
      if (mediaQuery?.removeEventListener) {
        mediaQuery.removeEventListener("change", update);
      }
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);

  return documentFullscreen;
}
