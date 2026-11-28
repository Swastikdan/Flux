/// Blocks the app until the selected Flux server answers.
///
/// A hosted web build has no local API, so "no server detected" is the normal
/// first-run state.
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, WifiOff } from "lucide-react";
import { ConnectScreen } from "./connect-screen";
import { PairScreen } from "./pair-screen";
import {
  activateServerUrl,
  findReachableAlternative,
  getApiBase,
  getConfiguredServerBase,
  probeServer,
  rememberServerCandidate,
  setServerUrl,
} from "@/server-config";
import { getClientRuntime } from "@/runtime-config";
import { accountRequest, isLocalPage, type SetupState, getAuthDevice } from "@/auth";
import { reportConnectionHealth, subscribeConnectionHealth, type ConnectionHealth } from "@/lib/connection-health";

type GateState =
  | { phase: "checking" }
  | { phase: "ready" }
  | { phase: "auth"; serverUrl: string }
  | { phase: "down"; error?: string; originUrl?: string };

/** Prevent a reload loop when two saved addresses both answer but disagree. */
function autoSwitchAllowed(): boolean {
  try {
    const last = Number(sessionStorage.getItem("flux:last-server-switch") ?? 0);
    return !Number.isFinite(last) || Date.now() - last > 60_000;
  } catch {
    return true;
  }
}

function markAutoSwitch(): void {
  try {
    sessionStorage.setItem("flux:last-server-switch", String(Date.now()));
  } catch {
    /* private mode */
  }
}

export function ServerGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<GateState>({ phase: "checking" });
  const [health, setHealth] = useState<ConnectionHealth>("online");
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      if (window.location.pathname === "/setup" && isLocalPage()) setServerUrl(window.location.origin);
      const base = getApiBase();
      const primary = await probeServer(base);
      if (cancelled) return;

      if (primary.ok) {
        rememberServerCandidate(
          getConfiguredServerBase(),
          undefined,
          primary.status.serverId,
        );
        const setup = await accountRequest<SetupState>("/setup").catch(() => null);
        const setupPage = window.location.pathname === "/setup";
        const clientPage = window.location.pathname === "/connect";
        if (setup && isLocalPage() && !setup.ownerCreated && !setup.setupComplete && !clientPage) {
          if (!setupPage) { window.location.replace("/setup"); return; }
          if (!setup.ownerCreated) { setState({ phase: "ready" }); return; }
        }
        const device = await getAuthDevice();
        if (cancelled) return;
        if (!device) {
          setState({ phase: "auth", serverUrl: primary.url });
          return;
        }
        setState({ phase: "ready" });
        return;
      }

      // If an explicit address is wrong but another saved address for this
      // server answers, switch to it instead of showing a dead-end screen.
      if (window.location.pathname !== "/connect") {
        const alternative = await findReachableAlternative(getConfiguredServerBase());
        if (cancelled) return;
        if (alternative && autoSwitchAllowed()) {
          markAutoSwitch();
          await activateServerUrl(alternative.candidate.url);
          if (!cancelled) window.location.reload();
          return;
        }
      }

      // If an explicit address is wrong but the page itself is being served by
      // a working Flux server, offer that same-origin server as a one-click
      // recovery. Skip the extra request when the page origin is the address
      // that just failed.
      let originUrl: string | undefined;
      const origin = window.location.origin;
      if (base !== origin) {
        const fallback = await probeServer(origin);
        if (cancelled) return;
        if (fallback.ok) originUrl = fallback.url;
      }

      // On a hosted first visit the "server" being probed is the static site
      // itself, so its "not a Flux server" error would be noise before the
      // viewer has typed anything. Keep it for the desktop fallback, where the
      // message explains that the bundled backend did not start.
      const firstHostedVisit = base === origin && !getClientRuntime().bundled;

      setState({
        phase: "down",
        error: firstHostedVisit ? undefined : primary.error,
        originUrl,
      });
    };

    void check();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => subscribeConnectionHealth(setHealth), []);

  const retryConnection = async () => {
    if (retrying) return;
    setRetrying(true);
    const result = await probeServer(getApiBase());
    if (!result.ok) {
      setHealth(result.error.includes("HTTP 5") ? "unavailable" : "offline");
      setRetrying(false);
      return;
    }
    const device = await getAuthDevice();
    if (!device) {
      setState({ phase: "auth", serverUrl: result.url });
      setRetrying(false);
      return;
    }
    reportConnectionHealth("online");
    setRetrying(false);
    await queryClient.invalidateQueries();
  };

  useEffect(() => {
    if (state.phase !== "ready" || health === "online") return;
    let cancelled = false;
    let delay = 3_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let probing = false;
    const schedule = (ms: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(probe, ms);
    };
    const probe = async () => {
      if (cancelled || probing) return;
      probing = true;
      const result = await probeServer(getApiBase());
      probing = false;
      if (cancelled) return;
      if (result.ok) {
        rememberServerCandidate(
          getConfiguredServerBase(),
          undefined,
          result.status.serverId,
        );
        const device = await getAuthDevice();
        if (cancelled) return;
        if (!device) {
          setState({ phase: "auth", serverUrl: result.url });
          return;
        }
        reportConnectionHealth("online");
        await queryClient.invalidateQueries();
        return;
      }
      // While the active address is down, try the other saved addresses before
      // backing off. This is what turns a network change into a short pause
      // instead of a dead connection screen.
      if (window.location.pathname !== "/connect") {
        const alternative = await findReachableAlternative(getConfiguredServerBase());
        if (cancelled) return;
        if (alternative && autoSwitchAllowed()) {
          markAutoSwitch();
          await activateServerUrl(alternative.candidate.url);
          if (!cancelled) window.location.reload();
          return;
        }
      }
      delay = Math.min(delay * 1.6, 15_000);
      schedule(delay);
    };
    const wake = () => {
      delay = 3_000;
      void probe();
    };
    schedule(delay);
    window.addEventListener("online", wake);
    const onVisibility = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [health, queryClient, state.phase]);

  // A revoked token during a session: drop back to the pairing screen instead
  // of leaving every page showing request errors.
  useEffect(() => {
    const onUnauthorized = () => {
      setState({ phase: "auth", serverUrl: getApiBase() });
    };
    window.addEventListener("flux:unauthorized", onUnauthorized);
    return () => window.removeEventListener("flux:unauthorized", onUnauthorized);
  }, []);

  // The dedicated connection page must stay reachable from the pairing screen.
  if (typeof window !== "undefined" && window.location.pathname === "/connect") {
    return <>{children}</>;
  }

  if (state.phase === "checking") {
    return <ConnectionSplash />;
  }

  if (state.phase === "down") {
    return (
      <ConnectScreen initialError={state.error} originUrl={state.originUrl} />
    );
  }

  if (state.phase === "auth") {
    return (
      <PairScreen
        serverUrl={state.serverUrl}
        onPaired={() => window.location.reload()}
      />
    );
  }

  return (
    <>
      {state.phase === "ready" && health !== "online" && (
        <div className="sticky top-0 z-[100] flex items-center justify-center gap-3 border-b border-warning/30 bg-surface px-4 py-2 text-xs text-foreground shadow-lg">
          {retrying ? <Loader2 size={15} className="animate-spin" /> : <WifiOff size={15} />}
          <span>
            {health === "offline"
              ? `Cannot reach ${getApiBase()}. Your screen will reconnect automatically.`
              : "The server is reachable, but an API request failed. Retrying automatically."}
          </span>
          <button
            type="button"
            onClick={() => void retryConnection()}
            disabled={retrying}
            className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground hover:text-muted disabled:opacity-50"
          >
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}
      {children}
    </>
  );
}

function ConnectionSplash() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <img src="/icon.svg" alt="Flux" className="h-12 w-12 animate-pulse" />
        <div className="flex items-center gap-2 text-sm font-medium text-muted">
          <span
            className="h-4 w-4 animate-spin rounded-full border-2 border-separator border-t-accent"
            aria-hidden="true"
          />
          Looking for your Flux server…
        </div>
      </div>
    </div>
  );
}
