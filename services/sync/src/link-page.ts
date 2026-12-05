/**
 * The device-approval page. A TV, phone or desktop app shows a short code;
 * the person opens this page (or types its address), signs in or creates an
 * account, and approves the code. Apps never embed a Clerk SDK or see a
 * password.
 *
 * Sign-in, sign-up and password reset are our own screens built on Clerk's
 * headless browser bundle: no Clerk components are mounted, so there is no
 * Clerk branding (or "development mode" badge) and the person never leaves
 * this page for a Clerk-hosted one. With `CLERK_PROXY` on, even Clerk's API
 * and script are served from this origin (`/__clerk/*`).
 */

import { FLUX_MARK_SVG } from "@/brand";
import { script } from "@/link-page/script";
import { styles } from "@/link-page/styles";

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export const CLERK_JS = "npm/@clerk/clerk-js@5/dist/clerk.headless.browser.js";

export interface LinkPageOptions {
  service: string;
  publishableKey: string;
  frontendApi: string;
  nonce: string;
  /** `https://<worker>/__clerk` when Clerk is proxied through this origin. */
  proxyUrl?: string | null;
}

/** Renders the page and its Content-Security-Policy for one request nonce. */
export function linkPage(options: LinkPageOptions) {
  const { service, publishableKey, frontendApi, nonce, proxyUrl } = options;
  const clerkScript = proxyUrl ? `${proxyUrl}/${CLERK_JS}` : `https://${frontendApi}/${CLERK_JS}`;
  const name = escapeHtml(service);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#09090b">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preload" href="/assets/archivo.woff2" as="font" type="font/woff2" crossorigin>
<title>${name} · Link a device</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<div class="brand"><span class="logo" aria-hidden="true">${FLUX_MARK_SVG}</span><span>${name}</span></div>
<main aria-live="polite">
  <div class="steps" id="steps" hidden aria-hidden="true"><span></span><span></span><span></span></div>

  <section id="view-loading">
    <h1>Link a device</h1>
    <p class="lead">Getting sign-in ready…</p>
    <div class="stack"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    <div class="loading"><span class="spinner" aria-hidden="true"></span><span>Loading secure sign-in</span></div>
  </section>

  <section id="view-failed" hidden>
    <h1>Sign-in didn't load</h1>
    <p class="lead">Check your connection, turn off content blockers for this page, and try again.</p>
    <button id="retry" type="button">Try again</button>
  </section>

  <section id="view-auth" hidden>
    <h1 id="auth-title">Sign in to continue</h1>
    <p class="lead">Sign in or create a free account, then approve the code on your device.</p>
    <div class="tabs" role="tablist">
      <button id="tab-in" type="button" role="tab" aria-selected="true">Sign in</button>
      <button id="tab-up" type="button" role="tab" aria-selected="false">Create account</button>
    </div>
    <form id="auth-form">
      <div class="field" id="name-field" hidden>
        <label for="name">Name <span class="optional">(optional)</span></label>
        <input id="name" autocomplete="name" placeholder="Alex Doe">
      </div>
      <div class="field">
        <label for="email">Email</label>
        <input id="email" type="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required>
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input id="password" type="password" autocomplete="current-password" placeholder="••••••••" required>
      </div>
      <div id="clerk-captcha"></div>
      <button id="auth-submit" type="submit">Sign in</button>
      <div class="meta" id="forgot-row">
        <button class="link" id="forgot" type="button">Forgot password?</button>
        <button class="link" id="email-code" type="button">Email me a code</button>
      </div>
    </form>
  </section>

  <section id="view-verify" hidden>
    <h1 id="verify-title">Check your email</h1>
    <p class="lead" id="verify-text"></p>
    <form id="verify-form">
      <div class="field">
        <label for="verify-code">Code</label>
        <input id="verify-code" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000" required>
      </div>
      <button id="verify-submit" type="submit">Continue</button>
      <div class="meta">
        <button class="link" type="button" data-back>Back</button>
        <button class="link" id="verify-resend" type="button">Send a new code</button>
      </div>
    </form>
  </section>

  <section id="view-second" hidden>
    <h1>Two-step verification</h1>
    <p class="lead" id="second-text"></p>
    <form id="second-form">
      <div class="field"><input id="second-code" class="otp" autocomplete="one-time-code" aria-label="Verification code" required></div>
      <button id="second-submit" type="submit">Verify</button>
      <div class="meta"><button class="link" type="button" data-back>Back</button></div>
    </form>
  </section>

  <section id="view-reset" hidden>
    <h1>Reset your password</h1>
    <p class="lead">We'll email you a code to set a new password.</p>
    <form id="reset-form">
      <div class="field">
        <label for="reset-email">Email</label>
        <input id="reset-email" type="email" autocomplete="email" inputmode="email" required>
      </div>
      <button id="reset-submit" type="submit">Send code</button>
      <div class="meta"><button class="link" type="button" data-back>Back to sign in</button></div>
    </form>
  </section>

  <section id="view-newpass" hidden>
    <h1>Choose a new password</h1>
    <p class="lead" id="newpass-text"></p>
    <form id="newpass-form">
      <div class="field">
        <label for="newpass-code">Code</label>
        <input id="newpass-code" class="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required>
      </div>
      <div class="field">
        <label for="newpass">New password</label>
        <input id="newpass" type="password" autocomplete="new-password" minlength="8" required>
      </div>
      <button id="newpass-submit" type="submit">Save and sign in</button>
      <div class="meta"><button class="link" type="button" data-back>Back to sign in</button></div>
    </form>
  </section>

  <section id="view-approve" hidden>
    <h1>Approve your device</h1>
    <p class="lead">Enter the code shown on your TV, phone or computer. Only approve a code you can see on your own screen right now.</p>
    <div class="account">
      <span class="avatar" id="avatar" aria-hidden="true"></span>
      <span class="who"><strong id="who-name"></strong><span id="who-email"></span></span>
      <button class="link" id="switch" type="button">Switch</button>
    </div>
    <form id="approve-form">
      <div class="field">
        <label for="code">Device code</label>
        <input id="code" class="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false"
               maxlength="9" placeholder="XXXX-XXXX" required>
      </div>
      <button id="approve-btn" type="submit" disabled>Approve device</button>
    </form>
  </section>

  <section id="view-done" hidden>
    <div class="done">
      <div class="check" aria-hidden="true">✓</div>
      <h1><span id="done-name"></span> is linked</h1>
      <p class="lead">It will start syncing your watch progress and lists in a few seconds. You can close this page.</p>
      <button class="ghost" id="again" type="button">Link another device</button>
    </div>
  </section>

  <div class="status" id="status" role="status"></div>
</main>
<footer>Your videos and files never leave your devices. Only watch progress and lists sync.</footer>
<script nonce="${nonce}" id="clerk-js" async crossorigin="anonymous"
        data-clerk-publishable-key="${escapeHtml(publishableKey)}"${proxyUrl ? ` data-clerk-proxy-url="${escapeHtml(proxyUrl)}"` : ""}
        src="${escapeHtml(clerkScript)}"></script>
<script nonce="${nonce}">${script}</script>
</body>
</html>`;
  const clerkOrigins = proxyUrl ? "" : ` https://${frontendApi}`;
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${clerkOrigins} https://challenges.cloudflare.com`,
    `connect-src 'self'${clerkOrigins}`,
    "img-src 'self' https: data:",
    // No nonce here: a nonce would disable 'unsafe-inline', which Clerk's captcha needs.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "frame-src https://challenges.cloudflare.com",
    "worker-src 'self' blob:",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return { html, csp };
}
