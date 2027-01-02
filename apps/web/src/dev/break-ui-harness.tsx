/// Dev-only `break-ui` harness: intercepts `/api/*` at the `fetch` boundary
/// when `?data=demo|worst|empty|one|huge` is set and mounts a neutral,
/// bottom-center segmented control so every screen can be flipped instantly.
///
/// Tree-shaken out of production builds via `import.meta.env.DEV` in `main.tsx`.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { QueryClient } from "@tanstack/react-query";
import {
  buildBreakUiState,
  buildSearchResponse,
  filterItemsForQuery,
  filterReviewForQuery,
  type BreakUiDataset,
  type BreakUiState,
} from "@/dev/break-ui-fixtures";

const VALID: ReadonlyArray<{ id: BreakUiDataset; label: string }> = [
  { id: "off", label: "Off" },
  { id: "demo", label: "Demo" },
  { id: "worst", label: "Worst case" },
  { id: "empty", label: "Empty" },
  { id: "one", label: "One" },
  { id: "huge", label: "1,000+ rows" },
];

const VALID_IDS = new Set<string>(VALID.map((v) => v.id));

function readDatasetFromUrl(): BreakUiDataset {
  const param = new URLSearchParams(window.location.search).get("data");
  if (param && VALID_IDS.has(param)) return param as BreakUiDataset;
  return "off";
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let activeDataset: BreakUiDataset = "off";
let activeState: BreakUiState | null = null;
let installed = false;
let realFetch: typeof window.fetch | null = null;

function handleMockFetch(input: RequestInfo | URL, init?: RequestInit): Response | null {
  if (!activeState) return null;
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return null;
  }
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  const method = (init?.method ?? "GET").toUpperCase();
  const s = activeState;

  if (path === "/api/images/missing-404") return new Response("Not Found", { status: 404 });
  if (path === "/api/server/status" || path === "/api/status" || path === "/api/health") {
    return json(s.status);
  }
  if (path === "/api/auth/setup") return json({ ownerCreated: true, setupComplete: true, step: 3 });
  if (path === "/api/auth/me") return json({ authenticated: true, user: s.me.user, device: s.me.device });
  if (path === "/api/auth/users" && method === "GET") return json({ users: s.users });
  if (path === "/api/auth/devices" && method === "GET") return json({ devices: s.myDevices });
  if (path === "/api/auth/admin/devices" && method === "GET") return json({ devices: s.allDevices });
  if (path === "/api/auth/certificate") return json(s.certificate);
  if (path === "/api/auth/pairing-code") return json(s.pairingCode);
  const rulesMatch = path.match(/^\/api\/auth\/users\/(\d+)\/rules$/);
  if (rulesMatch) return json({ rules: s.rulesByUser[Number(rulesMatch[1])] ?? [] });
  if (path.startsWith("/api/auth/") && method !== "GET") return json({ ok: true });

  if (path === "/api/home") return json(s.home);
  if (path === "/api/history") return json({ items: s.history, total: s.history.length });
  if (path === "/api/items") return json(filterItemsForQuery(s.items, url.searchParams));
  const similarMatch = path.match(/^\/api\/items\/([^/]+)\/similar$/);
  if (similarMatch) return json({ items: s.items.slice(0, 6) });
  const itemDetailMatch = path.match(/^\/api\/items\/([^/]+)$/);
  if (itemDetailMatch && method === "GET") {
    const key = decodeURIComponent(itemDetailMatch[1]!);
    const detail = s.titles[key] ?? Object.values(s.titles)[0];
    return detail ? json(detail) : json({ error: "Not found" }, 404);
  }
  if (path === "/api/search") return json(buildSearchResponse(s, url.searchParams.get("q") ?? ""));
  if (path === "/api/collections" && method === "GET") return json({ collections: s.collections });
  const colMatch = path.match(/^\/api\/collections\/(-?\d+)$/);
  if (colMatch && method === "GET") {
    const detail = s.collectionDetails[Number(colMatch[1])];
    return detail ? json(detail) : json({ error: "Not found" }, 404);
  }
  const personMatch = path.match(/^\/api\/people\/(\d+)$/);
  if (personMatch) {
    const detail = s.people[Number(personMatch[1])] ?? Object.values(s.people)[0];
    return detail ? json(detail) : json({ error: "Not found" }, 404);
  }

  if (path === "/api/libraries" && method === "GET") return json({ libraries: s.libraries });
  if (path === "/api/settings" && method === "GET") return json({ settings: s.settings, logLevel: s.settings.logLevel });
  if (path === "/api/matches/review") return json(filterReviewForQuery(s.review, url.searchParams));
  if (path === "/api/match/search") return json(s.matchSearch);
  if (path === "/api/admin/sessions") {
    return json({ sessions: s.sessions, active: s.sessions.filter((x) => x.active).length });
  }
  if (path === "/api/admin/trickplay/status") return json(s.trickplay);
  if (path === "/api/optimize/status") return json(s.optimizer);
  if (path === "/api/logs") return json({ lines: s.logs });
  if (path === "/api/crashes") return json({ crashes: s.crashes });
  if (path === "/api/diagnostics/playback") return json({ events: [] });

  return json({ ok: true });
}

function setDataset(next: BreakUiDataset) {
  activeDataset = next;
  activeState = next === "off" ? null : buildBreakUiState(next);
}

function ensureFetchPatched() {
  if (installed) return;
  installed = true;
  realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const mocked = handleMockFetch(input, init);
    if (mocked) return mocked;
    return realFetch!(input, init);
  };
}

function Toggle({ queryClient }: { queryClient: QueryClient }) {
  const [value, setValue] = useState<BreakUiDataset>(activeDataset);
  const [dirRtl, setDirRtl] = useState(false);

  useEffect(() => {
    document.documentElement.dir = dirRtl ? "rtl" : "ltr";
  }, [dirRtl]);

  const choose = (next: BreakUiDataset) => {
    const url = new URL(window.location.href);
    if (next === "off") url.searchParams.delete("data");
    else url.searchParams.set("data", next);
    window.history.replaceState(null, "", url.toString());
    setDataset(next);
    setValue(next);
    queryClient.clear();
    window.location.reload();
  };

  return (
    <div
      data-break-ui-toggle=""
      style={{
        position: "fixed",
        bottom: "12px",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 2147483647,
        display: "inline-flex",
        alignItems: "center",
        gap: "2px",
        padding: "3px",
        borderRadius: "9999px",
        background: "#e4e4e7",
        border: "1px solid #d4d4d8",
        boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "11px",
        fontWeight: 600,
        color: "#3f3f46",
        maxWidth: "calc(100vw - 16px)",
        overflowX: "auto",
      }}
    >
      {VALID.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => choose(opt.id)}
            style={{
              padding: "4px 10px",
              borderRadius: "9999px",
              border: "none",
              cursor: "pointer",
              whiteSpace: "nowrap",
              background: active ? "#ffffff" : "transparent",
              color: active ? "#09090b" : "#52525b",
              boxShadow: active ? "0 1px 2px rgba(0,0,0,0.12)" : "none",
            }}
          >
            {opt.label}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setDirRtl((v) => !v)}
        title="Toggle RTL direction"
        style={{
          padding: "4px 8px",
          borderRadius: "9999px",
          border: "none",
          cursor: "pointer",
          whiteSpace: "nowrap",
          background: dirRtl ? "#09090b" : "transparent",
          color: dirRtl ? "#ffffff" : "#52525b",
          marginLeft: "2px",
        }}
      >
        RTL
      </button>
    </div>
  );
}

export function installBreakUiHarness(queryClient: QueryClient) {
  ensureFetchPatched();
  setDataset(readDatasetFromUrl());
  const mount = document.createElement("div");
  mount.id = "break-ui-toggle-root";
  document.body.appendChild(mount);
  createRoot(mount).render(<Toggle queryClient={queryClient} />);
}
