/// `/watch/$fileId`: fullscreen browser playback (see `BrowserWatchPlayer`).
import { createFileRoute } from "@tanstack/react-router";
import { BrowserWatchPlayer } from "@/components/player/browser-watch-player";

export const Route = createFileRoute("/watch/$fileId")({ component: WatchRoute });

function WatchRoute() {
  const { fileId } = Route.useParams();
  return <BrowserWatchPlayer fileId={fileId} />;
}
