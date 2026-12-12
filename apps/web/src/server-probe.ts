import { connectionClient } from "@flux/api-client/contracts/connection";
import type { ServerStatus } from "@flux/api-client";
import {
  getServerCandidates,
  isLoopbackServerUrl,
  isSecurePage,
  normalizeServerUrl,
  type ServerCandidate,
} from "@/server-config";

const PROBE_TIMEOUT_MS = 7_000;

export type ProbeResult =
  | { ok: true; url: string; status: ServerStatus; latencyMs?: number }
  | { ok: false; error: string };

export interface ProbeOptions {
  timeoutMs?: number;
  /** Retry once on a dropped handshake. Defaults to true. */
  retry?: boolean;
}

/**
 * Verify that an address is a reachable Flux server. A static host returns
 * its SPA shell for `/api/server/status`, so a successful HTTP status alone is
 * not enough: the response must be Flux's JSON status payload.
 */
export async function probeServer(raw: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const first = await probeServerOnce(raw, options.timeoutMs ?? PROBE_TIMEOUT_MS);
  if (first.ok || options.retry === false) return first;
  // One quiet retry turns a dropped handshake or a laptop waking from sleep
  // into a successful connection instead of another manual attempt.
  if (!/Could not reach|did not answer/.test(first.error)) return first;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return probeServerOnce(raw, options.timeoutMs ?? PROBE_TIMEOUT_MS);
}

async function probeServerOnce(raw: string, timeoutMs: number): Promise<ProbeResult> {
  const base = normalizeServerUrl(raw);
  if (!base) {
    return {
      ok: false,
      error: "Enter a valid server address, for example http://192.168.1.20:8765.",
    };
  }

  if (isSecurePage() && base.startsWith("http://") && !isLoopbackServerUrl(base)) {
    return {
      ok: false,
      error:
        "This page is served over HTTPS, so the browser blocks a plain HTTP server. Use a private-network HTTPS address, or open Flux directly over HTTP on the local network.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();

  try {
    const response = await connectionClient((path, init) =>
      fetch(base + path, { ...init, cache: "no-store", signal: controller.signal }),
    ).status();

    if (!response.ok) {
      let detail = "";
      try {
        const body = (await response.json()) as { error?: unknown } | null;
        if (body && typeof body.error === "string") detail = body.error;
      } catch {
        /* not a JSON error body */
      }
      return {
        ok: false,
        error:
          detail ||
          (response.status === 404
            ? `No Flux server found at ${base}.`
            : `${base} answered with HTTP ${response.status}. Make sure the address is correct and Flux is running.`),
      };
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return {
        ok: false,
        error:
          "That address returned a webpage, not a Flux server. Enter the address of the Flux server itself (it usually uses port 8765).",
      };
    }

    const data = (await response.json()) as Partial<ServerStatus> | null;
    if (!data || typeof data.version !== "string" || typeof data.setupComplete !== "boolean") {
      return {
        ok: false,
        error: "That address is not a Flux server. Check the address and port.",
      };
    }

    return {
      ok: true,
      url: base,
      status: data as ServerStatus,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return {
        ok: false,
        error: `${base} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`,
      };
    }
    return {
      ok: false,
      error: `Could not reach ${base}. Make sure Flux is running and this device is on the same network (or that the address is publicly reachable).`,
    };
  } finally {
    clearTimeout(timer);
  }
}

interface CandidateProbe {
  candidate: ServerCandidate;
  result: ProbeResult;
  latencyMs: number | null;
}

/** Probe every remembered address in parallel, fastest first. */
async function probeServerCandidates(options: ProbeOptions = {}): Promise<CandidateProbe[]> {
  const candidates = getServerCandidates();
  if (!candidates.length) return [];
  const probes = await Promise.all(
    candidates.map(async (candidate) => {
      const started = performance.now();
      const result = await probeServer(candidate.url, {
        timeoutMs: options.timeoutMs ?? 3_000,
        retry: options.retry ?? false,
      });
      return {
        candidate,
        result,
        latencyMs: result.ok ? Math.max(1, Math.round(performance.now() - started)) : null,
      };
    }),
  );
  return probes.sort(
    (a, b) =>
      Number(b.result.ok) - Number(a.result.ok) ||
      (a.latencyMs ?? Number.MAX_SAFE_INTEGER) - (b.latencyMs ?? Number.MAX_SAFE_INTEGER),
  );
}

/** First reachable address other than the one that just failed. */
export async function findReachableAlternative(
  current: string,
): Promise<{ candidate: ServerCandidate; latencyMs: number } | null> {
  const normalized = normalizeServerUrl(current);
  const currentId = getServerCandidates().find(
    (candidate) => candidate.url === normalized,
  )?.serverId;
  const probes = await probeServerCandidates({ timeoutMs: 2_500, retry: false });
  for (const probe of probes) {
    if (!probe.result.ok) continue;
    if (normalizeServerUrl(probe.candidate.url) === normalized) continue;
    // Never silently fail over to a different Flux installation.
    if (currentId && probe.result.status.serverId && probe.result.status.serverId !== currentId) {
      continue;
    }
    return {
      candidate: probe.candidate,
      latencyMs: probe.latencyMs ?? 0,
    };
  }
  return null;
}
