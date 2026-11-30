/**
 * The device-approval page. A TV, phone or desktop app shows a short code and
 * opens this page; the user signs in with Clerk here and approves the code.
 * Apps never embed a Clerk SDK or see a password.
 */

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function linkPage(options: { service: string; publishableKey: string; frontendApi: string; nonce: string }) {
  const { service, publishableKey, frontendApi, nonce } = options;
  const clerkScript = `https://${frontendApi}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(service)} · Link a device</title>
<style nonce="${nonce}">
  :root { color-scheme: dark light; font-family: system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0b0d; color: #f4f4f5; }
  main { width: min(420px, 92vw); padding: 28px; border-radius: 18px; background: #16161a; box-shadow: 0 10px 40px #0008; }
  h1 { font-size: 1.25rem; margin: 0 0 6px; }
  p { color: #a1a1aa; line-height: 1.45; margin: 0 0 18px; }
  input { width: 100%; box-sizing: border-box; font: 600 1.5rem ui-monospace, monospace; letter-spacing: .2em; text-align: center;
          text-transform: uppercase; padding: 12px; border-radius: 12px; border: 1px solid #3f3f46; background: #0b0b0d; color: inherit; }
  button { width: 100%; margin-top: 14px; padding: 12px; font-size: 1rem; font-weight: 600; border: 0; border-radius: 12px;
           background: #f4f4f5; color: #0b0b0d; cursor: pointer; }
  button[disabled] { opacity: .5; cursor: default; }
  .secondary { background: transparent; color: #a1a1aa; border: 1px solid #3f3f46; }
  #status { min-height: 1.4em; margin-top: 14px; color: #a1a1aa; }
  #status.error { color: #f87171; } #status.ok { color: #4ade80; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>Link a device to ${escapeHtml(service)}</h1>
  <p>Only approve a code that is showing on your own screen right now. The device will sync your watch progress and lists.</p>
  <div id="sign-in"></div>
  <form id="approve" hidden>
    <input id="code" name="code" autocomplete="one-time-code" maxlength="9" placeholder="XXXX-XXXX" required>
    <button id="submit" type="submit">Approve device</button>
    <button id="sign-out" class="secondary" type="button">Use another account</button>
  </form>
  <div id="status" role="status"></div>
</main>
<script nonce="${nonce}" async crossorigin="anonymous" data-clerk-publishable-key="${escapeHtml(publishableKey)}"
        src="${escapeHtml(clerkScript)}"></script>
<script nonce="${nonce}">
(function () {
  var status = document.getElementById("status");
  var form = document.getElementById("approve");
  var code = document.getElementById("code");
  var submit = document.getElementById("submit");
  function say(text, kind) { status.textContent = text; status.className = kind || ""; }
  var initial = new URLSearchParams(location.search).get("code") || "";
  code.value = initial.toUpperCase().replace(/[^A-Z]/g, "").replace(/^(.{4})(.+)$/, "$1-$2").slice(0, 9);
  code.addEventListener("input", function () {
    var raw = code.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
    code.value = raw.length > 4 ? raw.slice(0, 4) + "-" + raw.slice(4) : raw;
  });
  function render() {
    var clerk = window.Clerk;
    if (clerk.user) {
      document.getElementById("sign-in").hidden = true;
      form.hidden = false;
      say("Signed in as " + (clerk.user.primaryEmailAddress ? clerk.user.primaryEmailAddress.emailAddress : "your account") + ".");
    } else {
      form.hidden = true;
      var target = document.getElementById("sign-in");
      target.hidden = false;
      clerk.mountSignIn(target, { forceRedirectUrl: location.href, signUpForceRedirectUrl: location.href });
    }
  }
  document.getElementById("sign-out").addEventListener("click", function () {
    window.Clerk.signOut().then(function () { location.reload(); });
  });
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    submit.disabled = true;
    say("Approving…");
    window.Clerk.session.getToken().then(function (token) {
      return fetch("/v1/device/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ userCode: code.value })
      });
    }).then(function (response) {
      return response.json().then(function (body) { return { ok: response.ok, body: body }; });
    }).then(function (result) {
      if (!result.ok) throw new Error(result.body && result.body.error || "Could not approve this code.");
      say("Approved “" + result.body.name + "”. You can close this page.", "ok");
      form.hidden = true;
    }).catch(function (error) {
      submit.disabled = false;
      say(error.message, "error");
    });
  });
  function boot() {
    if (!window.Clerk) return setTimeout(boot, 50);
    window.Clerk.load().then(function () {
      window.Clerk.addListener(render);
      render();
    }).catch(function () { say("Sign-in is unavailable right now.", "error"); });
  }
  boot();
})();
</script>
</body>
</html>`;
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' https://${frontendApi} https://challenges.cloudflare.com`,
    `connect-src 'self' https://${frontendApi}`,
    "img-src https: data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src https: data:",
    "frame-src https://challenges.cloudflare.com",
    "worker-src 'self' blob:",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return { html, csp };
}
