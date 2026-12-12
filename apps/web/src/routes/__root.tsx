/// App root: every page sits behind the server connection gate, and the app
/// chrome (top bar and mobile bar) wraps every page except the player.
import { createRootRoute, Outlet, useMatchRoute, useRouterState } from "@tanstack/react-router";
import { TopNav } from "@/components/topnav";
import { BottomNav } from "@/components/bottomnav";
import { ServerGate } from "@/components/server-gate";
import { useLibrarySync, usePrefetchRuntime } from "@/lib/prefetch-config";

// The offline cache follows the saved preferences everywhere in the app and
// refreshes itself after scans, so every screen can render without internet.
// It lives inside the gate so it only asks for signed-in data once the gate
// has a session; setup and the connect page have none, so they skip it.
function LibrarySync() {
  usePrefetchRuntime();
  useLibrarySync();
  return null;
}

function Shell() {
  // The player and the connection screen are chrome-less full-screen views.
  const matchRoute = useMatchRoute();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const watching = matchRoute({ to: "/watch/$fileId", fuzzy: true });
  const connecting = matchRoute({ to: "/connect", fuzzy: true });
  const chrome = !watching && !connecting && pathname !== "/setup";

  return (
    <ServerGate>
      {!connecting && pathname !== "/setup" && <LibrarySync />}
      <a href="#app-content" className="skip-link">
        Skip to content
      </a>
      {chrome ? (
        // A column exactly one screen tall at minimum: the page fills what the
        // nav leaves, so a short or empty page never scrolls.
        <div className="relative flex min-h-dvh min-w-0 flex-1 flex-col">
          <TopNav />
          <div
            id="app-content"
            tabIndex={-1}
            className="flex flex-1 flex-col pb-20 outline-none lg:pb-0"
          >
            {/* Keyed by pathname so each route gets one quiet entrance. */}
            <div key={pathname} className="page-enter flex flex-1 flex-col">
              <Outlet />
            </div>
          </div>
          <BottomNav />
        </div>
      ) : (
        <div id="app-content" tabIndex={-1} className="relative min-w-0 flex-1 outline-none">
          <div key={pathname} className="page-enter">
            <Outlet />
          </div>
        </div>
      )}
    </ServerGate>
  );
}

export const Route = createRootRoute({ component: Shell });
