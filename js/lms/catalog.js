/* Course catalogue (mounted inside the Careers page), course detail page, enrolment with coupon. */
(function () {
  "use strict";
  const L = window.FF_LMS, F = window.FF, U = L.util, { $, $$, esc } = F;

  function card(c) {
    return `<article class="card lms-course reveal"><a class="thumb" href="#/courses/${esc(c.slug)}" tabindex="-1" aria-hidden="true">${U.thumb(c)}</a>
      <div class="body"><div>${c.category ? `<span class="tag">${esc(c.category.name)}</span>` : ""}<span class="tag tag--digital">${esc(U.level(c.level))}</span></div>
      <h3><a href="#/courses/${esc(c.slug)}">${esc(c.title)}</a></h3><p>${esc(c.shortDescription)}</p>
      <div class="lms-meta"><span>${c.moduleCount} modules · ${c.lessonCount} lessons</span>${c.estimatedMinutes ? `<span>${esc(U.dur(c.estimatedMinutes * 60))}</span>` : ""}</div>
      <div class="card-meta"><b class="lms-price">${esc(U.money(c.priceCents, c.currency))}</b>${c.certificateEnabled ? `<span class="tag tag--rose">Certificate</span>` : ""}</div></div></article>`;
  }

  L.mountCatalog = async function (el) {
    if (!el) return;
    el.innerHTML = `<div class="section-head"><span class="eyebrow">Career &amp; Internship Programme</span><h2 id="lmsCatalogTitle">Learn with The Fairy Folio</h2>
      <p class="lead">Structured online courses with lessons, quizzes, assignments and a verifiable certificate. Create a free account to enrol.</p></div><div id="lmsCatBody"><div class="loading">Loading courses…</div></div>`;
    const body = $("#lmsCatBody", el);
    try {
      const [cats, list] = await Promise.all([L.api.get("/catalog/categories"), L.api.get("/catalog/courses")]);
      const state = { cat: "", level: "", q: "" };
      const draw = () => {
        const items = list.courses.filter((c) => (!state.cat || (c.category && c.category.slug === state.cat)) && (!state.level || c.level === state.level) &&
          (!state.q || (c.title + " " + c.shortDescription).toLowerCase().includes(state.q.toLowerCase())));
        $("#lmsGrid", el).innerHTML = items.length ? items.map(card).join("") : `<div class="empty" style="grid-column:1/-1"><div class="big">📚</div><h3>No courses match</h3><p>Try clearing the filters.</p></div>`;
        F.revealAll();
      };
      if (!list.courses.length) { body.innerHTML = `<div class="empty"><div class="big">📚</div><h3>Courses are coming soon</h3><p>We're preparing our first programme. Send an expression of interest below and we'll let you know.</p></div>`; return; }
      body.innerHTML = `<div class="lms-filters" role="group" aria-label="Filter courses">
          <label class="sr-only" for="lmsQ">Search courses</label><input id="lmsQ" type="search" placeholder="Search courses…">
          <label class="sr-only" for="lmsCat">Category</label><select id="lmsCat"><option value="">All categories</option>${cats.categories.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("")}</select>
          <label class="sr-only" for="lmsLvl">Level</label><select id="lmsLvl"><option value="">All levels</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></div>
        <div class="grid grid--cards" id="lmsGrid"></div>`;
      $("#lmsQ", el).addEventListener("input", (e) => { state.q = e.target.value; draw(); });
      $("#lmsCat", el).addEventListener("change", (e) => { state.cat = e.target.value; draw(); });
      $("#lmsLvl", el).addEventListener("change", (e) => { state.level = e.target.value; draw(); });
      draw();
    } catch (e) { body.innerHTML = U.fail(e); }
  };

  /* ---------- #/courses/:slug ---------- */
  L.routes.courses = (parts) => {
    const slug = parts[0];
    if (!slug) { location.hash = "#/careers"; return U.page("Courses", `<div class="loading">Loading…</div>`); }
    return { title: "Course — The Fairy Folio", html: `<div class="loading">Loading course…</div>`, after: async () => {
      const main = $("#main");
      try {
        const d = await L.api.get("/catalog/courses/" + encodeURIComponent(slug));
        if (!L.state.checked) await L.loadSession();
        const c = d.course;
        document.title = c.title + " — The Fairy Folio";
        const enrolled = d.enrollment && ["active", "completed"].includes(d.enrollment.status);
        const cta = enrolled ? `<a class="btn btn--primary" href="#/learn/${esc(c.slug)}">${d.enrollment.status === "completed" ? "Review course" : "Continue learning"}</a>`
          : `<button class="btn btn--primary" type="button" data-lms="enrol" data-id="${esc(c.id)}">${c.priceCents === 0 ? "Enrol for free" : "Enrol · " + esc(U.money(c.priceCents, c.currency))}</button>`;
        main.innerHTML = `${U.head(c.title, [{ label: "Home", href: "#/" }, { label: "Careers & Courses", href: "#/careers" }, { label: c.title }], c.shortDescription, c.category ? c.category.name : "Course")}
          <section class="section"><div class="container lms-detail">
            <div class="lms-detail-main">
              <div class="lms-hero-img">${U.thumb(c)}</div>
              <h2>About this course</h2><div class="lms-prose">${(c.description || c.shortDescription || "").split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("")}</div>
              ${c.objectives && c.objectives.length ? `<h2>What you'll learn</h2><ul class="lms-checks">${c.objectives.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
              <h2>Curriculum</h2>
              ${c.curriculum.length ? c.curriculum.map((m, i) => `<details class="lms-mod" ${i === 0 ? "open" : ""}><summary><b>Module ${i + 1}: ${esc(m.title)}</b> <span>${m.lessons.length} lessons</span></summary>
                ${m.description ? `<p>${esc(m.description)}</p>` : ""}<ul>${m.lessons.map((l) => `<li>${l.type === "video" ? "▶" : "📖"} ${esc(l.title)} ${l.durationSeconds ? `<small>${esc(U.dur(l.durationSeconds))}</small>` : ""}</li>`).join("")}
                ${m.quizzes.map((q) => `<li>📝 ${esc(q)}</li>`).join("")}${m.assignments.map((a) => `<li>📎 Assignment: ${esc(a)}</li>`).join("")}</ul></details>`).join("") : `<p>The curriculum is being prepared.</p>`}
              ${c.finalAssessment ? `<p class="lms-final">🎯 Includes a final assessment.</p>` : ""}
            </div>
            <aside class="lms-side"><div class="form-card">
              <div class="lms-price big">${esc(U.money(c.priceCents, c.currency))}</div>
              <ul class="lms-facts"><li><b>Level</b> ${esc(U.level(c.level))}</li><li><b>Modules</b> ${c.moduleCount}</li><li><b>Lessons</b> ${c.lessonCount}</li>
                ${c.estimatedMinutes ? `<li><b>Duration</b> ${esc(U.dur(c.estimatedMinutes * 60))}</li>` : ""}
                <li><b>Certificate</b> ${c.certificateEnabled ? "Available" : "Not offered"}</li></ul>
              ${cta}
              ${c.certificateEnabled ? `<p class="hint lms-cert-note"><b>Certificate:</b> a separate, optional service (${c.certificatePrice ? esc(U.moneyPlain(c.certificatePrice.priceCents, c.certificatePrice.currency)) : "fee applies"}), available only after you complete every mandatory lesson, quiz and assignment. ${c.certificateInfo ? esc(c.certificateInfo) : ""} <a href="#/certificate-policy">Certificate policy</a></p>` : ""}
            </div></aside></div></section>`;
        main.dataset.courseId = c.id; main.dataset.courseTitle = c.title; main.dataset.price = c.priceCents; main.dataset.cur = c.currency;
        F.revealAll();
      } catch (e) { main.innerHTML = `<section class="section"><div class="container">${e.status === 404 ? `<div class="empty"><div class="big">🔎</div><h2>Course not found</h2><a class="btn btn--primary" href="#/careers">See all courses</a></div>` : U.fail(e)}</div></section>`; }
    } };
  };

  /* ---------- enrol modal (price is only DISPLAYED here; the server recomputes it) ---------- */
  function enrolModal(courseId, title) {
    F.openModal(`<h2 id="modalTitle">Enrol in ${esc(title)}</h2>
      <form id="enrolForm" novalidate><div class="field"><label for="en_code">Have a coupon code?</label>
        <div class="lms-inline"><input id="en_code" name="code" autocomplete="off" autocapitalize="characters" placeholder="e.g. FAIRYFREE100"><button class="btn btn--soft btn--sm" type="button" id="enApply">Apply</button></div>
        <div class="err" aria-live="polite"></div></div>
        <div id="enQuote" class="lms-quote" aria-live="polite"></div>
        <button class="btn btn--primary" type="submit" id="enGo">Continue</button><div id="enStatus" aria-live="polite"></div></form>`);
    const form = $("#enrolForm"); const quoteBox = $("#enQuote"); const status = $("#enStatus");
    const draw = (q) => { quoteBox.innerHTML = `<dl><dt>Course price</dt><dd>${esc(U.moneyPlain(q.basePriceCents, q.currency))}</dd>${q.discountCents ? `<dt>Discount${q.coupon ? " (" + esc(q.coupon.code) + ")" : ""}</dt><dd>− ${esc(U.moneyPlain(q.discountCents, q.currency))}</dd>` : ""}<dt><b>You pay</b></dt><dd><b>${esc(U.moneyPlain(q.finalPriceCents, q.currency))}</b></dd></dl>`;
      $("#enGo").textContent = q.finalPriceCents === 0 ? "Enrol now — free" : "Continue to payment"; };
    const quote = async () => { const code = $("#en_code").value.trim(); try { const q = await L.api.post("/enrollments/quote", { courseId, couponCode: code || undefined }); $(".err", form).textContent = ""; draw(q); return q; }
      catch (e) { $(".err", form).textContent = code ? e.message : ""; if (!code) quoteBox.innerHTML = ""; return null; } };
    quote();
    $("#enApply").addEventListener("click", quote);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault(); const btn = $("#enGo"); U.busy(btn, true); status.innerHTML = "";
      try {
        const code = $("#en_code").value.trim();
        const r = await L.api.post("/enrollments", { courseId, couponCode: code || undefined });
        if (r.status === "enrolled") { F.closeOverlay($("#modalOverlay")); F.toast("You're enrolled! 🎉"); location.hash = "#/learn/" + r.enrollment.courseSlug; }
        else if (r.checkout && r.checkout.url) { status.innerHTML = U.notice("Redirecting you to the secure payment page…"); location.href = r.checkout.url; }
        else status.innerHTML = U.notice("Payment could not be started. Please try again later.", "error");
      } catch (e) { status.innerHTML = U.notice(esc(e.message), "error"); U.busy(btn, false); }
    });
  }
  L.actions.enrol = async (t) => {
    if (!L.state.checked) await L.loadSession();
    if (!L.state.user) { sessionStorage.setItem("ff_after_login", location.hash); F.toast("Please sign in or create a free account to enrol."); location.hash = "#/login"; return; }
    enrolModal(t.dataset.id, $("#main").dataset.courseTitle || "this course");
  };
})();
