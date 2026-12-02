/** Optional same-origin proxy for Clerk's Frontend API (`CLERK_PROXY=true`). */
import { clerkFrontendApi } from "./auth";
import type { Env } from "./env";
import { clientIp, json } from "./http";

export const CLERK_PROXY_PATH = "/__clerk";

export function clerkProxyEnabled(env: Env) {
  return env.CLERK_PROXY === "true" && Boolean(env.CLERK_SECRET_KEY) && Boolean(clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY));
}

/** Forwards `/__clerk/*` to Clerk's Frontend API (Clerk's documented proxy contract). */
export async function clerkProxy(request: Request, env: Env, url: URL) {
  const frontendApi = clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY);
  if (!frontendApi || !clerkProxyEnabled(env)) return json({ error: "Not found." }, 404);
  const target = new URL(`https://${frontendApi}${url.pathname.slice(CLERK_PROXY_PATH.length) || "/"}${url.search}`);
  const headers = new Headers(request.headers);
  for (const name of ["host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-real-ip"]) headers.delete(name);
  headers.set("Clerk-Proxy-Url", `${url.origin}${CLERK_PROXY_PATH}`);
  headers.set("Clerk-Secret-Key", env.CLERK_SECRET_KEY!);
  headers.set("X-Forwarded-For", clientIp(request));
  const upstream = await fetch(target, {
    method: request.method, headers, redirect: "manual",
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
  });
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: new Headers(upstream.headers) });
}
