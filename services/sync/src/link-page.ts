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

import { FLUX_MARK_SVG } from "./brand";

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

const styles = `
  @font-face {
    font-family: "Archivo"; font-style: normal; font-weight: 100 900; font-display: swap;
    src: url("/assets/archivo.woff2") format("woff2-variations"), url("/assets/archivo.woff2") format("woff2");
  }
  :root {
    color-scheme: dark;
    --bg: #09090b; --card: #131316; --card-2: #1b1b20; --line: #2a2a31; --line-2: #3a3a43;
    --text: #f5f5f6; --muted: #a0a0ab; --quiet: #6e6e78; --accent: #f5f5f6; --accent-text: #0b0b0d;
    --brand: #f5f5f6; --ok: #4ade80; --danger: #f87171;
    font-family: "Archivo", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body {
    min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 32px 16px; background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased;
    background-image: radial-gradient(60rem 30rem at 50% -10rem, #ffffff0d, transparent 70%);
  }
  .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 24px; font-size: 1.3rem; font-weight: 900; letter-spacing: -.02em; }
  .logo { width: 30px; height: 31px; display: block; }
  .logo svg { width: 100%; height: 100%; display: block; }
  main { width: min(440px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 22px;
         padding: 28px; box-shadow: 0 30px 80px #0009; }
  h1 { font-size: 1.4rem; font-weight: 800; line-height: 1.25; margin: 0 0 6px; letter-spacing: -.02em; }
  p { color: var(--muted); line-height: 1.5; margin: 0; font-size: .94rem; }
  .lead { margin-bottom: 22px; }
  .optional { font-weight: 400; color: var(--quiet); }
  label { display: block; font-size: .82rem; font-weight: 600; color: var(--muted); margin: 0 0 7px; }
  .field { margin-bottom: 14px; }
  input {
    width: 100%; font: inherit; font-size: 1rem; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--line-2);
    background: var(--bg); color: var(--text); outline: none; transition: border-color .15s, box-shadow .15s;
  }
  input:focus { border-color: var(--quiet); box-shadow: 0 0 0 3px #ffffff1a; }
  input.code { font: 700 1.7rem ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .28em; text-align: center;
               text-transform: uppercase; padding: 14px 10px; }
  input.otp { font: 600 1.35rem ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .4em; text-align: center; }
  button {
    width: 100%; font: inherit; font-size: .98rem; font-weight: 650; padding: 12px 16px; border-radius: 12px; border: 0;
    background: var(--accent); color: var(--accent-text); cursor: pointer; transition: transform .1s, opacity .15s, background .15s;
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  }
  button:hover { opacity: .92; } button:active { transform: scale(.985); }
  button[disabled] { opacity: .45; cursor: default; transform: none; }
  button.ghost { background: transparent; color: var(--muted); border: 1px solid var(--line-2); }
  button.ghost:hover { color: var(--text); border-color: var(--quiet); opacity: 1; }
  button.link { width: auto; padding: 0; background: none; color: var(--text); font-weight: 600; font-size: .88rem;
                text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--quiet); }
  .row { display: flex; gap: 10px; } .row > * { flex: 1; }
  .stack > * + * { margin-top: 10px; }
  .tabs { display: grid; grid-template-columns: 1fr 1fr; padding: 4px; gap: 4px; background: var(--bg); border: 1px solid var(--line);
          border-radius: 13px; margin-bottom: 18px; }
  .tabs button { background: transparent; color: var(--muted); padding: 9px; font-size: .9rem; border-radius: 9px; }
  .tabs button[aria-selected="true"] { background: var(--card-2); color: var(--text); box-shadow: 0 1px 0 #ffffff0d inset; }
  .divider { height: 1px; background: var(--line); margin: 22px 0; }
  .meta { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 12px; font-size: .88rem; color: var(--muted); }
  .account { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 14px; background: var(--card-2);
             border: 1px solid var(--line); margin-bottom: 18px; }
  .avatar { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; flex: none;
            background: var(--line-2); color: var(--text); }
  .account .who { flex: 1; min-width: 0; }
  .account .who strong { display: block; font-size: .95rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .account .who span { font-size: .8rem; color: var(--quiet); }
  .status { min-height: 1.3em; margin-top: 14px; font-size: .9rem; color: var(--muted); }
  .status.error { color: var(--danger); } .status.ok { color: var(--ok); }
  .steps { display: flex; gap: 6px; margin-bottom: 18px; }
  .steps span { height: 4px; flex: 1; border-radius: 4px; background: var(--line); }
  .steps span.on { background: var(--brand); }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent;
             animation: spin .7s linear infinite; flex: none; }
  .loading { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 34px 0 20px; color: var(--muted); }
  .loading .spinner { width: 28px; height: 28px; color: var(--text); }
  .skeleton { height: 46px; border-radius: 12px; width: 100%;
              background: linear-gradient(90deg, var(--card-2) 0%, #24242a 50%, var(--card-2) 100%); background-size: 200% 100%;
              animation: shimmer 1.2s ease-in-out infinite; }
  .done { text-align: center; padding: 8px 0 4px; }
  .check { width: 64px; height: 64px; margin: 0 auto 16px; border-radius: 50%; display: grid; place-items: center;
           background: #4ade8022; color: var(--ok); font-size: 30px; font-weight: 800; }
  .hint { font-size: .8rem; color: var(--quiet); margin-top: 18px; text-align: center; line-height: 1.5; }
  footer { margin-top: 18px; font-size: .78rem; color: var(--quiet); text-align: center; }
  #clerk-captcha:empty { display: none; }
  #clerk-captcha { margin: 4px 0 14px; }
  [hidden] { display: none !important; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .spinner, .skeleton { animation: none; } }
  @media (max-width: 480px) { main { padding: 22px 18px; border-radius: 18px; } }
`;

/** All client logic. Uses textContent only: nothing from Clerk or the URL is parsed as HTML. */
const script = `
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var views = ["view-loading", "view-failed", "view-auth", "view-verify", "view-second", "view-reset", "view-newpass", "view-approve", "view-done"];
  var clerk = null;
  var pending = null; // in-progress signIn / signUp for code steps
  var mode = "sign-in";

  function show(id) {
    views.forEach(function (v) { $(v).hidden = v !== id; });
    var step = id === "view-approve" ? 2 : id === "view-done" ? 3 : 1;
    $("steps").hidden = id === "view-loading" || id === "view-failed";
    [].forEach.call($("steps").children, function (bar, i) { bar.className = i < step ? "on" : ""; });
    var first = $(id).querySelector("input:not([type=hidden]):not([readonly])");
    if (first && !first.value) setTimeout(function () { first.focus(); }, 30);
  }
  function say(text, kind) { var s = $("status"); s.textContent = text || ""; s.className = "status" + (kind ? " " + kind : ""); }
  function busy(button, on, label) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = on;
    button.textContent = "";
    if (on) { var sp = document.createElement("span"); sp.className = "spinner"; button.appendChild(sp); }
    button.appendChild(document.createTextNode(on ? (label || "Please wait…") : button.dataset.label));
  }
  function message(error) {
    var first = error && error.errors && error.errors[0];
    if (first) return first.longMessage || first.message;
    return (error && error.message) || "Something went wrong. Try again.";
  }
  async function run(button, label, work) {
    say("");
    busy(button, true, label);
    try { await work(); } catch (error) { say(message(error), "error"); } finally { busy(button, false); }
  }

  // --- code -----------------------------------------------------------------
  function formatCode(value) {
    var raw = String(value || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
    return raw.length > 4 ? raw.slice(0, 4) + "-" + raw.slice(4) : raw;
  }
  var code = $("code");
  code.value = formatCode(new URLSearchParams(location.search).get("code"));
  code.addEventListener("input", function () { code.value = formatCode(code.value); refreshApprove(); });
  function codeReady() { return code.value.replace(/[^A-Z]/g, "").length === 8; }
  function refreshApprove() { $("approve-btn").disabled = !codeReady(); }

  // --- views ----------------------------------------------------------------
  function setMode(next) {
    mode = next;
    $("tab-in").setAttribute("aria-selected", String(next === "sign-in"));
    $("tab-up").setAttribute("aria-selected", String(next === "sign-up"));
    $("auth-title").textContent = next === "sign-in" ? "Sign in to continue" : "Create your account";
    $("auth-submit").dataset.label = next === "sign-in" ? "Sign in" : "Create account";
    $("auth-submit").textContent = $("auth-submit").dataset.label;
    $("password").autocomplete = next === "sign-in" ? "current-password" : "new-password";
    if (next === "sign-up") $("password").minLength = 8; else $("password").removeAttribute("minlength");
    $("forgot-row").hidden = next !== "sign-in";
    $("name-field").hidden = next !== "sign-up";
    say("");
  }
  function render() {
    if (!clerk) return;
    if (clerk.user) {
      var email = clerk.user.primaryEmailAddress ? clerk.user.primaryEmailAddress.emailAddress : "";
      var name = clerk.user.fullName || clerk.user.firstName || email || "Your account";
      $("who-name").textContent = name;
      $("who-email").textContent = email && email !== name ? email : "Signed in";
      $("avatar").textContent = (name || "?").trim().charAt(0).toUpperCase();
      if ($("view-done").hidden) { show("view-approve"); refreshApprove(); }
    } else if (!$("view-approve").hidden || !$("view-loading").hidden || !$("view-done").hidden) {
      show("view-auth");
    }
  }
  async function finish(session) {
    await clerk.setActive({ session: session });
    pending = null;
    say("");
    render();
  }

  // --- sign in / sign up ------------------------------------------------------
  $("tab-in").addEventListener("click", function () { setMode("sign-in"); });
  $("tab-up").addEventListener("click", function () { setMode("sign-up"); });
  $("auth-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var email = $("email").value.trim();
    var password = $("password").value;
    run($("auth-submit"), mode === "sign-in" ? "Signing in…" : "Creating account…", async function () {
      if (mode === "sign-in") {
        var attempt = await clerk.client.signIn.create({ identifier: email, password: password });
        await afterSignIn(attempt);
      } else {
        var name = $("name").value.trim().split(/\\s+/);
        var params = { emailAddress: email, password: password };
        if (name[0]) { params.firstName = name[0]; if (name.length > 1) params.lastName = name.slice(1).join(" "); }
        var signUp = await clerk.client.signUp.create(params);
        if (signUp.status === "complete") return finish(signUp.createdSessionId);
        await signUp.prepareEmailAddressVerification({ strategy: "email_code" });
        pending = { kind: "sign-up", resource: signUp };
        openVerify("Check your email", "We sent a 6-digit code to " + email + ". Enter it to finish creating your account.");
      }
    });
  });
  async function afterSignIn(attempt) {
    if (attempt.status === "complete") return finish(attempt.createdSessionId);
    if (attempt.status === "needs_second_factor") return startSecondFactor(attempt);
    if (attempt.status === "needs_first_factor") return startEmailCode(attempt);
    throw new Error("This account needs a sign-in step this page does not support yet.");
  }
  async function startEmailCode(attempt) {
    var factor = (attempt.supportedFirstFactors || []).filter(function (f) { return f.strategy === "email_code"; })[0];
    if (!factor) throw new Error("Enter your password to sign in.");
    await attempt.prepareFirstFactor({ strategy: "email_code", emailAddressId: factor.emailAddressId });
    pending = { kind: "first", resource: attempt };
    openVerify("Check your email", "We sent a sign-in code to " + (factor.safeIdentifier || "your email") + ".");
  }
  async function startSecondFactor(attempt) {
    var factors = attempt.supportedSecondFactors || [];
    var pick = function (s) { return factors.filter(function (f) { return f.strategy === s; })[0]; };
    var factor = pick("totp") || pick("email_code") || pick("phone_code") || pick("backup_code");
    if (!factor) throw new Error("This account needs a second step this page does not support yet.");
    if (factor.strategy === "email_code" || factor.strategy === "phone_code") {
      await attempt.prepareSecondFactor({ strategy: factor.strategy, emailAddressId: factor.emailAddressId, phoneNumberId: factor.phoneNumberId });
    }
    pending = { kind: "second", resource: attempt, strategy: factor.strategy };
    $("second-text").textContent = factor.strategy === "totp" ? "Enter the code from your authenticator app."
      : factor.strategy === "backup_code" ? "Enter one of your backup codes."
      : "Enter the code we sent to " + (factor.safeIdentifier || "you") + ".";
    $("second-code").value = "";
    show("view-second");
  }
  $("email-code").addEventListener("click", function () {
    var email = $("email").value.trim();
    if (!email) { say("Enter your email first.", "error"); $("email").focus(); return; }
    run($("email-code"), "Sending…", async function () {
      var attempt = await clerk.client.signIn.create({ identifier: email });
      if (attempt.status === "complete") return finish(attempt.createdSessionId);
      await startEmailCode(attempt);
    });
  });
  function openVerify(title, text) {
    $("verify-title").textContent = title;
    $("verify-text").textContent = text;
    $("verify-code").value = "";
    show("view-verify");
  }
  $("verify-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var value = $("verify-code").value.replace(/\\s+/g, "");
    run($("verify-submit"), "Checking…", async function () {
      if (!pending) throw new Error("Start again.");
      if (pending.kind === "sign-up") {
        var signUp = await pending.resource.attemptEmailAddressVerification({ code: value });
        if (signUp.status === "complete") return finish(signUp.createdSessionId);
        var missing = (signUp.missingFields || []).join(", ").replace(/_/g, " ");
        throw new Error(missing ? "Your account still needs: " + missing + "." : "Could not finish creating your account.");
      }
      var attempt = await pending.resource.attemptFirstFactor({ strategy: "email_code", code: value });
      await afterSignIn(attempt);
    });
  });
  $("verify-resend").addEventListener("click", function () {
    run($("verify-resend"), "Sending…", async function () {
      if (!pending) throw new Error("Start again.");
      if (pending.kind === "sign-up") await pending.resource.prepareEmailAddressVerification({ strategy: "email_code" });
      else {
        var factor = (pending.resource.supportedFirstFactors || []).filter(function (f) { return f.strategy === "email_code"; })[0];
        await pending.resource.prepareFirstFactor({ strategy: "email_code", emailAddressId: factor && factor.emailAddressId });
      }
      say("Sent a new code.", "ok");
    });
  });
  $("second-form").addEventListener("submit", function (event) {
    event.preventDefault();
    run($("second-submit"), "Checking…", async function () {
      var attempt = await pending.resource.attemptSecondFactor({ strategy: pending.strategy, code: $("second-code").value.trim() });
      if (attempt.status !== "complete") throw new Error("That code did not work.");
      await finish(attempt.createdSessionId);
    });
  });

  // --- password reset ----------------------------------------------------------
  $("forgot").addEventListener("click", function () {
    $("reset-email").value = $("email").value.trim();
    say("");
    show("view-reset");
  });
  $("reset-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var email = $("reset-email").value.trim();
    run($("reset-submit"), "Sending…", async function () {
      var attempt = await clerk.client.signIn.create({ strategy: "reset_password_email_code", identifier: email });
      pending = { kind: "reset", resource: attempt };
      $("newpass-code").value = ""; $("newpass").value = "";
      $("newpass-text").textContent = "We sent a code to " + email + ". Enter it with your new password.";
      show("view-newpass");
    });
  });
  $("newpass-form").addEventListener("submit", function (event) {
    event.preventDefault();
    run($("newpass-submit"), "Saving…", async function () {
      var attempt = await pending.resource.attemptFirstFactor({ strategy: "reset_password_email_code", code: $("newpass-code").value.trim() });
      if (attempt.status === "needs_new_password") attempt = await attempt.resetPassword({ password: $("newpass").value, signOutOfOtherSessions: true });
      await afterSignIn(attempt);
    });
  });
  [].forEach.call(document.querySelectorAll("[data-back]"), function (button) {
    button.addEventListener("click", function () { pending = null; say(""); show("view-auth"); });
  });

  // --- approve -------------------------------------------------------------------
  $("switch").addEventListener("click", function () {
    run($("switch"), "Signing out…", async function () { await clerk.signOut(); setMode("sign-in"); show("view-auth"); });
  });
  $("approve-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!codeReady()) { say("Enter the 8-letter code shown on your device.", "error"); return; }
    run($("approve-btn"), "Approving…", async function () {
      var token = await clerk.session.getToken({ skipCache: true });
      var response = await fetch("/v1/device/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ userCode: code.value })
      });
      var body = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(body.error || "Could not approve this code.");
      $("done-name").textContent = body.name || "Your device";
      show("view-done");
      history.replaceState(null, "", location.pathname);
    });
  });
  $("again").addEventListener("click", function () { code.value = ""; refreshApprove(); say(""); show("view-approve"); });

  // --- boot: keep the loading view until Clerk is fully ready ----------------------
  setMode("sign-in");
  var started = Date.now();
  function fail() { show("view-failed"); }
  $("retry").addEventListener("click", function () { location.reload(); });
  function boot() {
    if (!window.Clerk) {
      if (Date.now() - started > 20000) return fail();
      return setTimeout(boot, 50);
    }
    window.Clerk.load().then(function () {
      clerk = window.Clerk;
      clerk.addListener(render);
      if (!clerk.user) show("view-auth");
      render();
    }).catch(fail);
  }
  $("clerk-js").addEventListener("error", fail);
  boot();
})();
`;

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
