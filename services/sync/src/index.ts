/**
 * Flux Sync — reference backend for the Flux Sync protocol v1.
 *
 * Cloudflare Worker + D1. Sign-in is Clerk (via the device-link page, or a
 * Clerk session JWT sent directly by a web client) or, for self-hosting
 * without Clerk, static per-user tokens. See docs/SYNC.md.
 *
 * This file is the worker entry (wrangler `main`) and router; handlers live
 * in `device-link.ts`, `records.ts`, `account.ts` and `clerk-proxy.ts`.
 */
import { LIMITS, SYNC_PROTOCOL, type SyncInfo } from "../../../packages/sync-client/src/protocol";
import { deleteAccount, listDevices, revokeDevice, touch } from "./account";
import { authenticate, authMethods, clerkFrontendApi, randomToken } from "./auth";
import { archivoWoff2, FLUX_MARK_SVG } from "./brand";
import { CLERK_PROXY_PATH, clerkProxy, clerkProxyEnabled } from "./clerk-proxy";
import { deviceApprove, deviceStart, deviceToken } from "./device-link";
import type { Env, ExecutionContextLike } from "./env";
import { corsHeaders, HttpError, json } from "./http";
import { linkPage } from "./link-page";
import { sync } from "./records";

async function requireAuth(request: Request, env: Env) {
  const principal = await authenticate(request, env);
  if (!principal) throw new HttpError(401, "Sign in again to keep syncing.");
  return principal;
}

function wantsHtml(request: Request) {
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

async function route(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === CLERK_PROXY_PATH || pathname.startsWith(`${CLERK_PROXY_PATH}/`)) return clerkProxy(request, env, url);
  // People who type the server address into a browser land on the sign-in page.
  if (method === "GET" && pathname === "/" && wantsHtml(request) && clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY)) {
    return new Response(null, { status: 302, headers: { Location: "/link", "Cache-Control": "no-store" } });
  }
  if (method === "GET" && (pathname === "/" || pathname === "/v1/info")) {
    const info: SyncInfo = {
      protocol: SYNC_PROTOCOL, name: env.SERVICE_NAME || "Flux Sync", auth: authMethods(env),
      ...(authMethods(env).includes("device") ? { linkUrl: `${url.origin}/link` } : {}),
      limits: { maxChanges: LIMITS.maxChanges, maxValueBytes: LIMITS.maxValueBytes, maxKeyLength: LIMITS.maxKeyLength },
    };
    return json(info);
  }
  if (method === "GET" && pathname === "/assets/archivo.woff2") {
    return new Response(archivoWoff2(), { headers: {
      "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
    } });
  }
  if (method === "GET" && (pathname === "/favicon.svg" || pathname === "/favicon.ico")) {
    return new Response(FLUX_MARK_SVG, { headers: {
      "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff",
    } });
  }
  if (method === "GET" && pathname === "/link") {
    const frontendApi = clerkFrontendApi(env.CLERK_PUBLISHABLE_KEY);
    if (!frontendApi) return new Response("Device sign-in is not enabled on this server.", { status: 404 });
    const nonce = randomToken(16);
    const { html, csp } = linkPage({
      service: env.SERVICE_NAME || "Flux Sync", publishableKey: env.CLERK_PUBLISHABLE_KEY!.trim(), frontendApi, nonce,
      proxyUrl: clerkProxyEnabled(env) ? `${url.origin}${CLERK_PROXY_PATH}` : null,
    });
    return new Response(html, { headers: {
      "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp, "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    } });
  }
  if (method === "POST" && pathname === "/v1/device/start") return deviceStart(request, env, url);
  if (method === "POST" && pathname === "/v1/device/approve") return deviceApprove(request, env);
  if (method === "POST" && pathname === "/v1/device/token") return deviceToken(request, env);

  if (pathname.startsWith("/v1/")) {
    const principal = await requireAuth(request, env);
    touch(env, ctx, principal);
    if (method === "POST" && pathname === "/v1/sync") return sync(request, env, principal);
    if (method === "GET" && pathname === "/v1/devices") return listDevices(env, principal);
    const device = /^\/v1\/devices\/([A-Za-z0-9_:-]{1,80})$/.exec(pathname);
    if (method === "DELETE" && device) return revokeDevice(env, principal, device[1]!);
    if (method === "DELETE" && pathname === "/v1/account") return deleteAccount(env, principal);
  }
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let response: Response;
    try {
      response = await route(request, env, ctx);
    } catch (error) {
      if (error instanceof HttpError) response = json({ error: error.message }, error.status);
      else {
        console.error("flux-sync", error);
        response = json({ error: "The sync server hit an error. Try again." }, 500);
      }
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
};
