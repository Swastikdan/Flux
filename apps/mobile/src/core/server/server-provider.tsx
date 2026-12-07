import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import {
  authenticateServer,
  clearStoredSession,
  loadStoredSession,
  probeServer,
  saveStoredSession,
  ServerUnauthorizedError,
  serverJson,
  type ServerAuth,
  type ServerSession,
  type ServerStatus,
} from "@/core/server/server-client";
import { ServerCatalog } from "@/core/server/server-catalog";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import { connectivity } from "@/shared/lib/connectivity";

export type ServerConnectionStatus =
  | "loading"
  | "disconnected"
  | "connected"
  | "offline"
  | "revoked";

interface ServerContextValue {
  session: ServerSession | null;
  server: ServerStatus | null;
  status: ServerConnectionStatus;
  error: string | null;
  catalog: ServerCatalog | null;
  connect(address: string, auth: ServerAuth): Promise<ServerSession>;
  disconnect(): Promise<void>;
  retry(): Promise<void>;
  clearError(): void;
}

const Context = createContext<ServerContextValue | null>(null);

export function ServerProvider({ children }: React.PropsWithChildren) {
  const [session, setSession] = useState<ServerSession | null>(null);
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [status, setStatus] = useState<ServerConnectionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const currentSession = useRef<ServerSession | null>(null);
  const revision = useRef(0);
  const storageWrites = useRef(Promise.resolve());
  const persistSession = useCallback((value: ServerSession | null) => {
    const update = storageWrites.current.catch(() => {}).then(() =>
      value ? saveStoredSession(value) : clearStoredSession(),
    );
    storageWrites.current = update;
    return update;
  }, []);
  const dropSession = useCallback(async (expected: ServerSession) => {
    if (currentSession.current !== expected) return;
    currentSession.current = null;
    revision.current++;
    setSession(null);
    setServer(null);
    setStatus("revoked");
    await persistSession(null);
  }, [persistSession]);
  const onCatalogUnauthorized = useEventCallback((expected: ServerSession) => {
    void dropSession(expected);
  });

  const verify = useCallback(async (value: ServerSession) => {
    const probed = await probeServer(value.address);
    if (probed.serverId !== value.serverId) {
      throw new ServerUnauthorizedError(
        "That address now belongs to a different Flux Server. Sign in again.",
      );
    }
    await serverJson(value, "/api/auth/me");
    return probed;
  }, []);

  useEffect(() => {
    let live = true;
    const request = revision.current;
    const active = () => live && request === revision.current;
    void (async () => {
      const stored = await loadStoredSession();
      if (!active()) return;
      if (!stored) {
        setStatus("disconnected");
        return;
      }
      currentSession.current = stored;
      setSession(stored);
      try {
        const probed = await verify(stored);
        if (!active()) return;
        setServer(probed);
        setStatus("connected");
      } catch (caught) {
        if (!active()) return;
        if (caught instanceof ServerUnauthorizedError) {
          setError(caught.message);
          await dropSession(stored);
          return;
        }
        setStatus("offline");
        setError(
          caught instanceof Error
            ? caught.message
            : "The server is not reachable right now.",
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [dropSession, verify]);

  const catalog = useMemo(
    () =>
      session && status === "connected"
        ? new ServerCatalog(session, () => onCatalogUnauthorized(session))
        : null,
    [onCatalogUnauthorized, session, status],
  );

  useEffect(() => {
    if (!catalog) return;
    const controller = new AbortController();
    void catalog.refreshCounts(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [catalog]);

  const connect = useCallback(
    async (address: string, auth: ServerAuth) => {
      const next = await authenticateServer(address, auth);
      const request = ++revision.current;
      const previous = currentSession.current;
      currentSession.current = next;
      try {
        await persistSession(next);
      } catch (error) {
        if (request === revision.current) currentSession.current = previous;
        throw error;
      }
      if (request !== revision.current) return next;
      setSession(next);
      setStatus("connected");
      setError(null);
      const probed = await probeServer(next.address).catch(() => null);
      if (request !== revision.current) return next;
      setServer(
        probed ?? {
          version: "",
          serverId: next.serverId,
          setupComplete: true,
          ownerCreated: true,
        },
      );
      return next;
    },
    [persistSession],
  );

  const disconnect = useCallback(async () => {
    const previous = currentSession.current;
    currentSession.current = null;
    revision.current++;
    setSession(null);
    setServer(null);
    setStatus("disconnected");
    setError(null);
    await persistSession(null);
    if (previous) {
      await serverJson(previous, "/api/auth/logout", { method: "POST" }).catch(
        () => {},
      );
    }
  }, [persistSession]);

  const retry = useCallback(async () => {
    const current = session;
    if (!current) {
      setStatus("disconnected");
      return;
    }
    if (currentSession.current !== current) return;
    const request = ++revision.current;
    setStatus("loading");
    try {
      const probed = await verify(current);
      if (request !== revision.current) return;
      setServer(probed);
      setStatus("connected");
      setError(null);
    } catch (caught) {
      if (request !== revision.current) return;
      if (caught instanceof ServerUnauthorizedError) {
        setError(caught.message);
        await dropSession(current);
        return;
      }
      setStatus("offline");
      setError(
        caught instanceof Error
          ? caught.message
          : "The server is not reachable right now.",
      );
    }
  }, [dropSession, session, verify]);

  useEffect(() => {
    if (!session || status !== "offline") return;
    let online = connectivity.getSnapshot() === true;
    const onConnectivity = connectivity.subscribe(() => {
      const next = connectivity.getSnapshot() === true;
      if (!online && next && AppState.currentState === "active") void retry();
      online = next;
    });
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void retry();
    });
    return () => {
      onConnectivity();
      appState.remove();
    };
  }, [retry, session, status]);

  const value = useMemo<ServerContextValue>(
    () => ({
      session,
      server,
      status,
      error,
      catalog,
      connect,
      disconnect,
      retry,
      clearError: () => setError(null),
    }),
    [catalog, connect, disconnect, error, retry, server, session, status],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useServer() {
  const value = useContext(Context);
  if (!value) throw new Error("ServerProvider is missing");
  return value;
}
