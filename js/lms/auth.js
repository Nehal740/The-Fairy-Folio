/* Sign in / register / forgot / reset pages. */
(function () {
  "use strict";
  const L = window.FF_LMS, F = window.FF, U = L.util, { $, esc } = F;

  const shell = (title, inner, aside) => U.page(title, `${U.head(title, [{ label: "Home", href: "#/" }, { label: title }])}<section class="section"><div class="container lms-auth"><div class="form-card">${inner}</div>
    <aside class="info-card"><h3>${aside ? aside.h : "Your learning space"}</h3><ul>${(aside ? aside.items : ["Your progress is saved automatically", "Only you can see your results", "Verifiable certificates when you finish"]).map((i) => `<li>✦ ${esc(i)}</li>`).join("")}</ul></aside></div></section>`);

  function afterLogin() { const to = sessionStorage.getItem("ff_after_login"); sessionStorage.removeItem("ff_after_login"); location.hash = to && to.startsWith("#/") && !to.startsWith("#/login") ? to : "#/dashboard"; }
  function field(id, label, attrs, hint) { return `<div class="field"><label for="${id}">${label}</label><input id="${id}" ${attrs}>${hint ? `<div class="hint">${hint}</div>` : ""}<div class="err" aria-live="polite"></div></div>`; }
  function submitter(form, status, fn) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); const btn = $("button[type=submit]", form); U.busy(btn, true); status.innerHTML = ""; U.fieldErrors(form, null);
      try { await fn(Object.fromEntries(new FormData(form))); } catch (err) { U.fieldErrors(form, err); status.innerHTML = U.notice(esc(err.offline ? "The learning platform server isn't running." : err.message), "error"); }
      U.busy(btn, false);
    });
  }

  L.routes.login = () => {
    const p = shell("Sign in", `<form id="loginForm" novalidate>
      ${field("li_email", "Email", 'name="email" type="email" autocomplete="email" required')}
      ${field("li_pw", "Password", 'name="password" type="password" autocomplete="current-password" required')}
      <button class="btn btn--primary" type="submit">Sign in</button><div id="liStatus"></div>
      <p class="lms-links"><a href="#/forgot-password">Forgot your password?</a> · <a href="#/register">Create an account</a></p></form>`);
    p.after = () => { submitter($("#loginForm"), $("#liStatus"), async (v) => { let r; try { r = await L.api.post("/auth/login", v); } catch (err) { if (err.code === "EMAIL_NOT_VERIFIED") { F.toast("Please verify your email first."); location.hash = "#/verify-email?email=" + encodeURIComponent(v.email); return; } throw err; } L.state.user = r.user; L.updateAccount(); F.toast("Welcome back, " + r.user.fullName.split(" ")[0] + "!"); r.user.role === "admin" && !sessionStorage.getItem("ff_after_login") ? (location.hash = "#/admin") : afterLogin(); }); };
    return p;
  };
  L.routes.register = () => {
    const p = shell("Create your account", `<form id="regForm" novalidate>
      ${field("rg_name", "Full name <span class='req'>*</span>", 'name="fullName" autocomplete="name" required', "This name appears on your certificate.")}
      ${field("rg_email", "Email <span class='req'>*</span>", 'name="email" type="email" autocomplete="email" required')}
      ${field("rg_pw", "Password <span class='req'>*</span>", 'name="password" type="password" autocomplete="new-password" required minlength="10"', "At least 10 characters. Avoid common passwords.")}
      <div class="field"><label class="check"><input type="checkbox" name="marketing" checked> Email me about new books and updates (you can unsubscribe any time)</label></div>
      <button class="btn btn--primary" type="submit">Create account</button><div id="rgStatus"></div>
      <p class="hint">We will email you a 6-digit code to verify your address.</p>
      <p class="hint">By creating an account you agree to our <a href="#/terms">Terms</a> and <a href="#/privacy">Privacy Policy</a>.</p>
      <p class="lms-links">Already registered? <a href="#/login">Sign in</a></p></form>`);
    p.after = () => { submitter($("#regForm"), $("#rgStatus"), async (v) => { const r = await L.api.post("/auth/register", { fullName: v.fullName, email: v.email, password: v.password, marketingOptIn: v.marketing === "on" }); sessionStorage.setItem("ff_mail_cfg", r.emailConfigured ? "1" : "0"); location.hash = "#/verify-email?email=" + encodeURIComponent(r.email); }); };
    return p;
  };
  L.routes["verify-email"] = (parts, q) => {
    const em = String(q.email || "");
    const cfg = sessionStorage.getItem("ff_mail_cfg");
    const p = shell("Verify your email", `<form id="veForm" novalidate>
      <p>We sent a 6-digit code to <b>${esc(em) || "your email"}</b>. Enter it below to finish creating your account. It expires in 15 minutes.</p>
      ${cfg === "0" ? U.notice("Email sending is not set up on this server yet. When running locally, the code is printed in the server console (Docker: <code>docker compose logs web</code>).", "info") : ""}
      ${em ? "" : field("ve_email", "Email", 'name="email" type="email" autocomplete="email" required')}
      ${field("ve_code", "Verification code", 'name="code" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" required style="font-size:1.6rem;letter-spacing:.5rem;text-align:center"')}
      <button class="btn btn--primary" type="submit">Verify &amp; continue</button><div id="veStatus"></div>
      <p class="lms-links"><button class="btn btn--ghost btn--sm" type="button" id="veResend">Send a new code</button> · <a href="#/register">Use a different email</a></p></form>`,
      { h: "Almost there", items: ["Checking your email keeps your account and certificates safe", "Didn’t get it? Look in spam, or send a new code"] });
    p.after = () => {
      submitter($("#veForm"), $("#veStatus"), async (v) => {
        const r = await L.api.post("/auth/verify-email", { email: em || String(v.email || "").trim(), code: String(v.code || "").trim() });
        sessionStorage.removeItem("ff_mail_cfg"); L.state.user = r.user; L.updateAccount(); F.toast("Email verified. Welcome to The Fairy Folio!"); afterLogin();
      });
      const btn = $("#veResend"); let left = 0, timer = null;
      const tick = () => { btn.disabled = left > 0; btn.textContent = left > 0 ? `Send a new code (${left}s)` : "Send a new code"; };
      const cool = (n) => { left = n; tick(); clearInterval(timer); timer = setInterval(() => { left--; tick(); if (left <= 0) clearInterval(timer); }, 1000); };
      cool(60);
      btn.addEventListener("click", async () => {
        const target = em || ($("#ve_email") ? $("#ve_email").value.trim() : ""); if (!target) { $("#veStatus").innerHTML = U.notice("Enter your email first.", "error"); return; }
        try { const r = await L.api.post("/auth/resend-verification", { email: target }); $("#veStatus").innerHTML = U.notice(esc(r.message), "ok"); cool(60); }
        catch (err) { $("#veStatus").innerHTML = U.notice(esc(err.message), "error"); }
      });
    };
    return p;
  };
  L.routes["forgot-password"] = () => {
    const p = shell("Reset your password", `<form id="fpForm" novalidate><p>Enter your email and we'll send a reset link if an account exists.</p>
      ${field("fp_email", "Email", 'name="email" type="email" autocomplete="email" required')}
      <button class="btn btn--primary" type="submit">Send reset link</button><div id="fpStatus"></div><p class="lms-links"><a href="#/login">Back to sign in</a></p></form>`);
    p.after = () => { submitter($("#fpForm"), $("#fpStatus"), async (v) => { const r = await L.api.post("/auth/forgot-password", v); $("#fpStatus").innerHTML = U.notice(esc(r.message), "ok"); }); };
    return p;
  };
  L.routes["reset-password"] = (parts, q) => {
    const p = shell("Choose a new password", `<form id="rpForm" novalidate>
      ${field("rp_pw", "New password", 'name="password" type="password" autocomplete="new-password" required minlength="10"', "At least 10 characters.")}
      <button class="btn btn--primary" type="submit">Update password</button><div id="rpStatus"></div></form>`);
    p.after = () => { submitter($("#rpForm"), $("#rpStatus"), async (v) => { await L.api.post("/auth/reset-password", { token: q.token || "", password: v.password }); F.toast("Password updated. Please sign in."); location.hash = "#/login"; }); };
    return p;
  };
})();
