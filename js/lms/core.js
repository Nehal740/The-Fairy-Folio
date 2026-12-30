/* The Fairy Folio — learning platform core: API client, session, router, shared helpers. No frameworks. */
(function () {
  "use strict";
  const F = window.FF;
  const { $, $$, esc } = F;
  const API = (window.FF_CONFIG && window.FF_CONFIG.apiBase) || "";

  const L = (window.FF_LMS = { routes: {}, state: { user: null, csrf: "", checked: false, offline: false }, util: {} });

  /* ---------- API ---------- */
  async function api(method, path, body, opts) {
    opts = opts || {};
    const h = {};
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    if (L.state.csrf && method !== "GET") h["X-CSRF-Token"] = L.state.csrf;
    let res;
    if (location.protocol === "file:" && !API) { L.state.offline = true; const err = new Error("The learning platform server is not running."); err.offline = true; throw err; } // opened by double-click: no server, no calls
    try { res = await fetch(API + "/api" + path, { method, headers: h, body: payload, credentials: "same-origin" }); }
    catch (e) { L.state.offline = true; const err = new Error("The learning platform server is not reachable."); err.offline = true; throw err; }
    L.state.offline = false;
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("json")) {
      // a static-only host (e.g. VS Code Live Server) answers /api with an HTML 404 or 405
      L.state.offline = true; const err = new Error("The learning platform server is not running."); err.offline = true; throw err;
    }
    const data = await res.json();
    if (data && data.csrfToken) L.state.csrf = data.csrfToken;
    if (!res.ok) {
      const err = new Error((data.error && data.error.message) || "Something went wrong.");
      err.status = res.status; err.code = data.error && data.error.code; err.details = data.error && data.error.details;
      if (res.status === 401 && L.state.user && !opts.quiet) { L.state.user = null; L.state.csrf = ""; L.updateAccount(); }
      throw err;
    }
    return data;
  }
  L.api = { get: (p) => api("GET", p), post: (p, b) => api("POST", p, b), put: (p, b) => api("PUT", p, b), patch: (p, b) => api("PATCH", p, b), del: (p) => api("DELETE", p) };

  /* ---------- session ---------- */
  L.loadSession = async function () {
    try { const d = await api("GET", "/auth/me", undefined, { quiet: true }); L.state.user = d.user; if (d.csrfToken) L.state.csrf = d.csrfToken; }
    catch (e) { L.state.user = null; }
    L.state.checked = true; L.updateAccount();
  };
  L.updateAccount = function () {
    const u = L.state.user;
    $$("[data-account-link]").forEach((a) => {
      a.setAttribute("href", u ? "#/dashboard" : "#/login");
      if (a.id === "acctBtn") { a.setAttribute("aria-label", u ? "Open your dashboard (" + u.fullName + ")" : "Sign in"); a.title = u ? u.fullName : "Sign in"; a.classList.toggle("is-signed-in", !!u); }
      else a.innerHTML = u ? "👤 My dashboard" : "👤 Sign in";
    });
  };
  L.logout = async function () { try { await L.api.post("/auth/logout", {}); } catch (e) {} L.state.user = null; L.state.csrf = ""; L.updateAccount(); location.hash = "#/"; F.toast("You have been signed out."); };

  /* ---------- helpers ---------- */
  const U = L.util;
  U.money = (cents, cur) => (cents === 0 ? "Free" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(cents / 100));
  U.moneyPlain = (cents, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format((cents || 0) / 100);
  U.date = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
  U.dateTime = (d) => (d ? new Date(d).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  U.dur = (sec) => { if (!sec) return ""; const m = Math.round(sec / 60); return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + (m % 60 ? (m % 60) + " min" : ""); };
  U.size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
  U.level = (l) => ({ beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" }[l] || l);
  U.bar = (pct, label) => `<div class="lms-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${esc(label || "Progress")}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
  U.notice = (html, kind) => `<div class="lms-note lms-note--${kind || "info"}" role="${kind === "error" ? "alert" : "status"}">${html}</div>`;
  U.offlineBox = () => `<div class="lms-offline"><div class="big" aria-hidden="true">🔌</div><h3>The learning platform server isn't running</h3>
    <p>The website itself is working, but courses, sign-in and certificates need the Fairy Folio server. Start it with <code>cd server &amp;&amp; npm run dev</code> and open <code>http://localhost:3000</code> (see <a href="README.md">README</a> for the one-time setup).</p></div>`;
  U.fail = (e) => (e && e.offline ? U.offlineBox() : `<div class="empty"><div class="big">😕</div><h2>We couldn't load this</h2><p>${esc((e && e.message) || "Please try again.")}</p></div>`);
  U.fieldErrors = (form, err) => {
    $$(".err", form).forEach((x) => (x.textContent = ""));
    if (err && err.details) Object.entries(err.details).forEach(([k, v]) => { const f = form.querySelector(`[name="${k}"]`); const e = f && f.closest(".field") && f.closest(".field").querySelector(".err"); if (e) e.textContent = v; });
  };
  U.busy = (btn, on, text) => { if (!btn) return; if (on) { btn.dataset.t = btn.textContent; btn.disabled = true; btn.textContent = text || "Please wait…"; } else { btn.disabled = false; if (btn.dataset.t) btn.textContent = btn.dataset.t; } };
  U.head = (title, crumbs, lead, eyebrow) => `<section class="page-head"><div class="container">${F.crumbs(crumbs)}${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}<h1>${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ""}</div></section>`;
  U.thumb = (c) => (c.thumbnail ? `<img src="${esc(c.thumbnail)}" alt="" loading="lazy">` : window.FF_ART ? window.FF_ART("children", c.slug || c.id, "") : "");
  U.page = (title, inner) => ({ title: title + " — The Fairy Folio", html: inner });
  U.requireUser = (render) => ({ title: "Sign in — The Fairy Folio", html: `<div class="loading" id="lmsGate">Loading…</div>`,
    after: async () => {
      if (!L.state.checked) await L.loadSession();
      const box = $("#lmsGate"); if (!box) return;
      if (L.state.offline) { box.outerHTML = `<section class="section"><div class="container">${U.offlineBox()}</div></section>`; return; }
      if (!L.state.user) { sessionStorage.setItem("ff_after_login", location.hash); location.hash = "#/login"; return; }
      render(box);
    } });
  U.requireAdmin = (render) => U.requireUser((box) => {
    if (L.state.user.role !== "admin") { box.outerHTML = `<section class="section"><div class="container"><div class="empty"><div class="big">🔒</div><h2>Administrators only</h2><p>This area is only for The Fairy Folio team.</p><a class="btn btn--primary" href="#/dashboard">Go to my dashboard</a></div></div></section>`; return; }
    render(box);
  });

  /* ---------- router ---------- */
  const OWNED = ["courses", "login", "register", "verify-email", "forgot-password", "reset-password", "dashboard", "learn", "admin", "verify", "privacy", "terms", "refund-policy", "course-policy", "certificate-policy"];
  L.owns = (a) => OWNED.includes(a) && typeof L.routes[a] === "function";
  L.page = (parts, query) => L.routes[parts[0]](parts.slice(1), query || {});
  L.afterRoute = function () {
    const m = $("#modalOverlay"); if (m && m.classList.contains("open")) F.closeOverlay(m); // never leave a dialog open across pages
    if (!L.state.checked) L.loadSession();
  };

  /* delegated actions (strict CSP: no inline handlers) */
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-lms]"); if (!t) return;
    const fn = L.actions && L.actions[t.dataset.lms]; if (fn) { e.preventDefault(); fn(t, e); }
  });
  L.actions = { logout: () => L.logout() };
  document.addEventListener("DOMContentLoaded", () => { L.loadSession(); });
})();
