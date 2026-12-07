import { useEventCallback } from "@/shared/hooks/use-event-callback";
import { useCallback, useEffect, useId, useState } from "react";
import { audienceVersion } from "@/core/content/audience";
import { resourceKey } from "@/core/resources/resource-key";

const resourceCache = new Map<string, unknown>();

const invalidations = new Set<() => void>();

type ResourceState<T> = { key: string; value: T | null; loading: boolean; error: string | null };

export function invalidateLocalResources() {
  resourceCache.clear();
  for (const invalidate of invalidations) invalidate();
}

export function useResource<T>(
  load: (signal: AbortSignal, publish: (value: T) => void) => Promise<T>,
  keys: React.DependencyList,
  namespace?: string,
  /** Synchronous value from a background prefetch, used on the first frame. */
  peek?: () => T | null | undefined,
) {
  const instance = useId();
  const cacheKey = resourceKey(namespace || instance, [audienceVersion(), ...keys]);
  function initial(): ResourceState<T> {
    const cached = resourceCache.get(cacheKey) as T | undefined;
    const first = cached === undefined ? peek?.() ?? undefined : cached;
    return { key: cacheKey, value: first ?? null, loading: first === undefined, error: null };
  }
  const [state, setState] = useState(initial);
  const [revision, setRevision] = useState(0);
  const loadLatest = useEventCallback(load);
  let current = state;
  if (state.key !== cacheKey) {
    current = initial();
    setState(current);
  }
  const retry = useCallback(() => {
    setState((previous) => previous.error ? { ...previous, error: null } : previous);
    setRevision(n => n + 1);
  }, []);
  useEffect(() => {
    const invalidate = retry;
    invalidations.add(invalidate);
    return () => {
      invalidations.delete(invalidate);
    };
  }, [retry]);
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    void loadLatest(controller.signal, (partial) => {
      if (!live) return;
      setState((previous) => previous.key === cacheKey && previous.value === null
        ? { ...previous, value: partial }
        : previous);
    })
      .then((v) => {
        if (live) {
          resourceCache.set(cacheKey, v);
          if (resourceCache.size > 128)
            resourceCache.delete(resourceCache.keys().next().value!);
          setState((previous) => previous.key === cacheKey
            ? { ...previous, value: v, loading: false, error: null }
            : previous);
        }
      })
      .catch((e) => {
        if (live && !controller.signal.aborted) {
          setState((previous) => previous.key === cacheKey
            ? { ...previous, loading: false, error: e instanceof Error ? e.message : "Could not load this screen." }
            : previous);
        }
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [revision, cacheKey, loadLatest]);
  return { value: current.value, error: current.error, loading: current.loading, retry };
}
