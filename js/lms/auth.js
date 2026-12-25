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
    p.after = () => { submitter($("#loginForm"), $("#liStatus"), async (v) => { const r = await L.api.post("/auth/login", v); L.state.user = r.user; L.updateAccount(); F.toast("Welcome back, " + r.user.fullName.split(" ")[0] + "!"); r.user.role === "admin" && !sessionStorage.getItem("ff_after_login") ? (location.hash = "#/admin") : afterLogin(); }); };
    return p;
  };
  L.routes.register = () => {
    const p = shell("Create your account", `<form id="regForm" novalidate>
      ${field("rg_name", "Full name <span class='req'>*</span>", 'name="fullName" autocomplete="name" required', "This name appears on your certificate.")}
      ${field("rg_email", "Email <span class='req'>*</span>", 'name="email" type="email" autocomplete="email" required')}
      ${field("rg_pw", "Password <span class='req'>*</span>", 'name="password" type="password" autocomplete="new-password" required minlength="10"', "At least 10 characters. Avoid common passwords.")}
      <button class="btn btn--primary" type="submit">Create account</button><div id="rgStatus"></div>
      <p class="hint">By creating an account you agree to our <a href="#/terms">Terms</a> and <a href="#/privacy">Privacy Policy</a>.</p>
      <p class="lms-links">Already registered? <a href="#/login">Sign in</a></p></form>`);
    p.after = () => { submitter($("#regForm"), $("#rgStatus"), async (v) => { const r = await L.api.post("/auth/register", v); L.state.user = r.user; L.updateAccount(); F.toast("Account created. Welcome!"); afterLogin(); }); };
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
