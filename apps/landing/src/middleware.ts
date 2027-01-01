import { defineMiddleware } from "astro:middleware";

const dev = import.meta.env.DEV;
const csp = dev
  ? "default-src 'none'; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'"
  : "default-src 'none'; font-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'";

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (response.headers.get("content-type")?.startsWith("text/html")) {
    response.headers.set("Content-Security-Policy", csp);
    if (!response.headers.has("Cache-Control"))
      response.headers.set("Cache-Control", "public, max-age=60");
  }
  return response;
});
