/**
 * Client logic for the device-approval page: Clerk headless sign-in, sign-up,
 * email codes, second factors, password reset and the approve call. Uses
 * textContent only: nothing from Clerk or the URL is parsed as HTML.
 */
export const script = `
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
