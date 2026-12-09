/// Blocks the app until the selected Flux server answers.
///
/// A hosted web build has no local API, so "no server detected" is the normal
/// first-run state.
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle as Loader2, RefreshCw, WifiX as WifiOff } from "@keyline-icons/react";
import { ConnectScreen } from "@/components/connect-screen";
import { PairScreen } from "@/components/pair-screen";
import {
  activateServerUrl,
  clearServerUrl,
  getApiBase,
  getConfiguredServerBase,
  hasServerOverride,
  rememberServerCandidate,
  setServerUrl,
} from "@/server-config";
import { findReachableAlternative, probeServer } from "@/server-probe";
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
        if (cancelled) return;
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
    const reconnect = async () => {
      const result = await probeServer(getApiBase());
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
    const probe = async () => {
      if (cancelled || probing) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      probing = true;
      try {
        await reconnect();
      } finally {
        probing = false;
      }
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
        <div className="sticky top-0 z-[100] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-surface-secondary px-4 py-2 text-xs text-foreground">
          <span className="inline-flex items-center gap-2">
            {retrying ? <Loader2 size={14} className="animate-spin" /> : <WifiOff size={14} />}
            {health === "offline"
              ? `Cannot reach ${getApiBase()}. Reconnecting automatically.`
              : "The server is reachable, but an API request failed. Retrying automatically."}
          </span>
          <span className="inline-flex items-center gap-3 font-semibold">
            <button
              type="button"
              onClick={() => void retryConnection()}
              disabled={retrying}
              className="inline-flex items-center gap-1 hover:text-muted disabled:opacity-50"
            >
              <RefreshCw size={13} /> Retry
            </button>
            {/* A stale saved address is the usual cause; dropping it falls
                back to the server that served this page. */}
            {health === "offline" && hasServerOverride() && (
              <button
                type="button"
                onClick={() => {
                  clearServerUrl();
                  window.location.reload();
                }}
                className="hover:text-muted"
              >
                Reset server
              </button>
            )}
            {health === "offline" && (
              <a href="/connect" className="hover:text-muted">
                Change server
              </a>
            )}
          </span>
        </div>
      )}
      {children}
    </>
  );
}

/**
 * Same brand mark, wordmark and accent bar as the inline boot splash in
 * index.html, so the hand-off from boot to "finding the server" is seamless.
 */
function ConnectionSplash() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6">
      <div className="relative flex flex-col items-center gap-5 text-center">
        <div className="flex items-center gap-3">
          <img
            src="/icon.svg"
            alt=""
            className="h-[43px] w-10 drop-shadow-[0_6px_18px_rgba(4,133,247,0.35)]"
          />
          <span className="text-[30px] font-black tracking-[-0.02em] text-foreground">
            Flux
          </span>
        </div>
        <div
          className="relative h-[3px] w-[120px] overflow-hidden rounded-full bg-default"
          aria-hidden="true"
        >
          <span className="absolute inset-y-0 left-0 w-2/5 animate-[flux-boot-slide_1.1s_cubic-bezier(0.65,0,0.35,1)_infinite] rounded-full bg-accent motion-reduce:w-full motion-reduce:animate-none" />
        </div>
        {/* Positioned below the centred stack so the mark and bar do not move
            when the boot splash hands over to this screen. */}
        <p className="absolute top-full mt-5 whitespace-nowrap text-sm font-medium text-muted">
          Looking for your Flux server…
        </p>
      </div>
    </div>
  );
}
