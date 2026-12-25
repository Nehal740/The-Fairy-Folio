/* Student area: dashboard, course outline, lesson player, quizzes, assignments, certificates. */
(function () {
  "use strict";
  const L = window.FF_LMS, F = window.FF, U = L.util, { $, $$, esc } = F;
  let timers = [];
  const clearTimers = () => { timers.forEach(clearInterval); timers = []; };
  window.addEventListener("hashchange", clearTimers);

  /* ---------------- dashboard ---------------- */
  L.routes.dashboard = (parts, q) => U.requireUser(async (box) => {
    const main = $("#main");
    try {
      const d = await L.api.get("/me/dashboard");
      const u = L.state.user;
      document.title = "My dashboard — The Fairy Folio";
      const payNote = { success: ["ok", "Payment received and verified. Thank you!"], pending: ["info", "Your payment is still being confirmed. This page will update once the bank confirms it."], failed: ["error", "Your payment was not completed. You have not been charged for an enrolment."], unverified: ["error", "We couldn't verify that payment yet. If money left your account, contact us with your payment reference."] }[q.payment];
      main.innerHTML = `${U.head("Welcome, " + u.fullName.split(" ")[0], [{ label: "Home", href: "#/" }, { label: "My dashboard" }], "Your courses, progress, results and certificates — only you can see this page.", "Student dashboard")}
      <section class="section"><div class="container">
        ${payNote ? U.notice(esc(payNote[1]), payNote[0]) : ""}
        ${u.role === "admin" ? `<p><a class="btn btn--soft btn--sm" href="#/admin">Open admin console →</a></p>` : ""}
        <div class="lms-stats"><div><b>${d.courses.length}</b><span>Enrolled courses</span></div><div><b>${d.courses.reduce((a, c) => a + c.modulesCompleted, 0)}</b><span>Modules completed</span></div>
          <div><b>${d.pendingAssignmentCount}</b><span>Pending assignments</span></div><div><b>${d.certificates.length}</b><span>Certificates</span></div></div>
        <h2>My courses</h2>
        ${d.courses.length ? `<div class="grid grid--cards">${d.courses.map((c) => `<article class="card"><a class="thumb" href="#/learn/${esc(c.slug)}" tabindex="-1" aria-hidden="true">${U.thumb(c)}</a><div class="body">
          <h3><a href="#/learn/${esc(c.slug)}">${esc(c.title)}</a></h3>${U.bar(c.percent, c.title + " progress")}<p class="lms-meta"><span>${c.percent}% complete</span><span>${c.modulesCompleted}/${c.modulesTotal} modules</span></p>
          ${c.status === "completed" ? `<span class="tag tag--digital">Completed ${esc(U.date(c.completedAt))}</span>` : c.status !== "active" ? `<span class="tag tag--rose">${esc(c.status)}</span>` : ""}
          ${c.pendingAssignments.length ? `<p class="hint">Pending: ${c.pendingAssignments.map((a) => esc(a.title)).join(", ")}</p>` : ""}
          <div class="card-meta"><a class="btn btn--primary btn--sm" href="#/learn/${esc(c.slug)}">${c.percent ? "Continue" : "Start"}</a></div></div></article>`).join("")}</div>` : `<div class="empty"><div class="big">🎓</div><h3>You haven't enrolled yet</h3><p>Browse our programme and enrol in your first course.</p><a class="btn btn--primary" href="#/careers">Browse courses</a></div>`}
        <h2 style="margin-top:44px">Assessment results</h2>
        <div class="lms-two"><div><h3>Quizzes</h3>${d.assessmentResults.quizzes.length ? `<ul class="lms-list">${d.assessmentResults.quizzes.map((x) => `<li><b>${esc(x.title)}</b> <small>${esc(x.course)}</small><span class="tag ${x.passed ? "tag--digital" : "tag--rose"}">${x.percent}% · ${x.passed ? "Passed" : "Not passed"}</span></li>`).join("")}</ul>` : `<p class="hint">No quiz attempts yet.</p>`}</div>
        <div><h3>Assignments</h3>${d.assessmentResults.assignments.length ? `<ul class="lms-list">${d.assessmentResults.assignments.map((x) => `<li><b>${esc(x.title)}</b><span class="tag ${x.status === "approved" ? "tag--digital" : "tag--rose"}">${esc(x.status.replace("_", " "))}${x.grade != null ? " · " + x.grade + "/" + x.maxPoints : ""}</span>${x.feedback ? `<small>“${esc(x.feedback)}”</small>` : ""}</li>`).join("")}</ul>` : `<p class="hint">No submissions yet.</p>`}</div></div>
        <h2 style="margin-top:44px">Certificates</h2>
        ${d.certificates.length ? `<ul class="lms-list">${d.certificates.map((c) => `<li><b>${esc(c.courseTitle)}</b> <small>Issued ${esc(U.date(c.issuedAt))} · ID ${esc(c.publicId)}${c.status !== "valid" ? " · revoked" : ""}</small>
          ${c.status === "valid" ? `<span><a class="btn btn--soft btn--sm" href="${"/api/certificates/" + esc(c.publicId) + "/pdf"}" download>Download PDF</a> <a class="btn btn--ghost btn--sm" href="#/verify/${esc(c.publicId)}">Verification page</a> <a class="btn btn--ghost btn--sm" target="_blank" rel="noopener" href="https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME&name=${encodeURIComponent(c.courseTitle)}&organizationName=${encodeURIComponent("The Fairy Folio")}&certId=${encodeURIComponent(c.publicId)}&certUrl=${encodeURIComponent(location.origin + "/#/verify/" + c.publicId)}">Add to LinkedIn</a></span>` : ""}</li>`).join("")}</ul>` : `<p class="hint">Certificates appear here after you complete a course and your certificate request is verified.</p>`}
        <h2 style="margin-top:44px">My profile</h2><div id="lmsProfile"></div>
      </div></section>`;
      profile($("#lmsProfile"));
    } catch (e) { if (e.status !== 401) main.innerHTML = `<section class="section"><div class="container">${U.fail(e)}</div></section>`; }
  });

  async function profile(el) {
    const p = (await L.api.get("/me")).profile;
    el.innerHTML = `<div class="form-card"><form id="profForm" novalidate><div class="form-grid">
      <div class="field"><label for="pf_n">Full name</label><input id="pf_n" name="fullName" value="${esc(p.fullName)}"><div class="hint">Used on certificates issued from now on.</div><div class="err"></div></div>
      <div class="field"><label>Email</label><input value="${esc(p.email)}" disabled></div>
      <div class="field"><label for="pf_p">Phone</label><input id="pf_p" name="phone" value="${esc(p.phone)}"></div>
      <div class="field"><label for="pf_c">Country</label><input id="pf_c" name="country" value="${esc(p.country)}"></div></div>
      <button class="btn btn--primary" type="submit">Save profile</button> <button class="btn btn--ghost" type="button" data-lms="logout">Sign out</button><div id="pfStatus"></div></form>
      <hr><form id="pwForm" novalidate><h3>Change password</h3><div class="form-grid"><div class="field"><label for="pw_o">Current password</label><input id="pw_o" name="currentPassword" type="password" autocomplete="current-password"><div class="err"></div></div>
      <div class="field"><label for="pw_n">New password</label><input id="pw_n" name="newPassword" type="password" autocomplete="new-password"><div class="err"></div></div></div><button class="btn btn--soft" type="submit">Change password</button><div id="pwStatus"></div></form></div>`;
    const wire = (form, status, fn, ok) => form.addEventListener("submit", async (e) => { e.preventDefault(); U.fieldErrors(form, null); status.innerHTML = ""; try { await fn(Object.fromEntries(new FormData(form))); status.innerHTML = U.notice(ok, "ok"); form.reset && form.id === "pwForm" && form.reset(); } catch (er) { U.fieldErrors(form, er); status.innerHTML = U.notice(esc(er.message), "error"); } });
    wire($("#profForm"), $("#pfStatus"), async (v) => { await L.api.patch("/me", v); L.state.user.fullName = v.fullName; }, "Profile saved.");
    wire($("#pwForm"), $("#pwStatus"), (v) => L.api.post("/auth/change-password", v), "Password changed. Other devices were signed out.");
  }

  /* ---------------- learn router ---------------- */
  L.routes.learn = (parts) => {
    const [slug, kind, id] = parts;
    if (!slug) { location.hash = "#/dashboard"; return U.page("Learn", `<div class="loading">Loading…</div>`); }
    if (kind === "lesson") return U.requireUser(() => lesson(slug, id));
    if (kind === "quiz") return U.requireUser(() => quiz(slug, id));
    if (kind === "assignment") return U.requireUser(() => assignment(slug, id));
    return U.requireUser(() => outline(slug));
  };

  const icon = { completed: "✅", locked: "🔒", in_progress: "◐", available: "○" };
  async function outline(slug) {
    const main = $("#main");
    try {
      const d = await L.api.get("/learn/courses/" + encodeURIComponent(slug));
      document.title = d.course.title + " — The Fairy Folio";
      const p = d.progress;
      const lessonRow = (l) => `<li class="lms-row ${l.locked ? "is-locked" : ""}">${l.locked ? `<span>${icon.locked} ${esc(l.title)}</span>` : `<a href="#/learn/${esc(slug)}/lesson/${l.id}">${icon[l.status] || "○"} ${esc(l.title)}</a>`}
        <small>${l.type === "video" ? "Video" : "Reading"}${l.durationSeconds ? " · " + esc(U.dur(l.durationSeconds)) : ""}${!l.hasVideo && l.type === "video" ? " · video coming soon" : ""}${!l.required ? " · optional" : ""}</small>${!l.completed && l.percent ? `<small>${l.percent}%</small>` : ""}</li>`;
      const quizRow = (z, label) => `<li class="lms-row ${z.locked ? "is-locked" : ""}">${z.locked ? `<span>🔒 ${esc(z.title)}</span>` : `<a href="#/learn/${esc(slug)}/quiz/${z.id}">${z.passed ? "✅" : "📝"} ${esc(z.title)}</a>`}<small>${label} · pass mark ${z.passPercent}%${z.bestPercent != null ? " · best " + z.bestPercent + "%" : ""}${z.attemptsRemaining != null ? " · " + z.attemptsRemaining + " attempts left" : ""}${z.questionCount === 0 ? " · questions coming soon" : ""}</small></li>`;
      main.innerHTML = `${U.head(d.course.title, [{ label: "Home", href: "#/" }, { label: "My dashboard", href: "#/dashboard" }, { label: d.course.title }])}
      <section class="section"><div class="container lms-outline">
        <div class="lms-overall"><div><b>${p.percent}%</b> complete · ${p.done} of ${p.total} required items</div>${U.bar(p.percent, "Course progress")}
          ${d.enrollment.status === "completed" ? U.notice("🎉 You have completed this course.", "ok") : d.enrollment.status !== "active" ? U.notice("This enrolment is " + esc(d.enrollment.status) + ". Please contact us.", "error") : ""}
          ${p.nextLessonId && d.enrollment.status === "active" ? `<a class="btn btn--primary" href="#/learn/${esc(slug)}/lesson/${p.nextLessonId}">${p.percent ? "Continue where you left off" : "Start the first lesson"}</a>` : ""}</div>
        ${d.modules.map((m, i) => `<div class="lms-modblock"><h3>Module ${i + 1}: ${esc(m.title)} ${m.complete ? "✅" : ""}</h3>${m.description ? `<p>${esc(m.description)}</p>` : ""}
          <ul class="lms-rows">${m.lessons.map(lessonRow).join("")}${m.quizzes.map((z) => quizRow(z, "Quiz")).join("")}
          ${m.assignments.map((a) => `<li class="lms-row ${a.locked ? "is-locked" : ""}">${a.locked ? `<span>🔒 ${esc(a.title)}</span>` : `<a href="#/learn/${esc(slug)}/assignment/${a.id}">${a.done ? "✅" : "📎"} ${esc(a.title)}</a>`}<small>Assignment · ${esc(a.status.replace("_", " "))}${a.grade != null ? " · " + a.grade + "/" + a.maxPoints : ""}${a.dueAt ? " · due " + esc(U.date(a.dueAt)) : ""}</small></li>`).join("")}</ul></div>`).join("")}
        ${d.finalAssessment ? `<div class="lms-modblock"><h3>Final assessment</h3><ul class="lms-rows">${quizRow(d.finalAssessment, "Final")}</ul></div>` : ""}
        ${d.course.certificateEnabled ? `<div class="lms-modblock" id="lmsCert"><h3>Certificate</h3><div class="loading">Checking eligibility…</div></div>` : ""}
      </div></section>`;
      if (d.course.certificateEnabled) certPanel(d.course.id);
    } catch (e) { main.innerHTML = `<section class="section"><div class="container">${e.code === "NOT_ENROLLED" ? `<div class="empty"><div class="big">🔑</div><h2>You're not enrolled in this course</h2><a class="btn btn--primary" href="#/courses/${esc(slug)}">View course</a></div>` : U.fail(e)}</div></section>`; }
  }

  async function certPanel(courseId) {
    const box = $("#lmsCert"); if (!box) return;
    try {
      const e = await L.api.get("/certificates/eligibility/" + courseId);
      const price = U.moneyPlain(e.price.priceCents, e.price.currency);
      let h;
      if (e.certificate) h = `<p>Your certificate (ID <b>${esc(e.certificate.publicId)}</b>) is ${e.certificate.status === "valid" ? "ready." : "revoked."}</p>${e.certificate.status === "valid" ? `<a class="btn btn--primary" href="/api/certificates/${esc(e.certificate.publicId)}/pdf" download>Download PDF</a> <a class="btn btn--ghost" href="#/verify/${esc(e.certificate.publicId)}">Public verification page</a>` : ""}`;
      else if (!e.eligible) h = `<p>${esc(e.reason || "")} The certificate is optional and costs <b>${esc(price)}</b>. It is issued only after all mandatory requirements are complete and payment is verified.</p>`;
      else if (e.request && e.request.status === "payment_pending") h = U.notice("Your payment is being verified. Your certificate will be issued once it is confirmed.");
      else h = `<p>You've completed every requirement. A verified certificate costs <b>${esc(price)}</b>.</p><button class="btn btn--primary" type="button" data-lms="certRequest" data-course="${courseId}">${e.request ? "Continue certificate request" : "Request certificate"}</button><div id="certStatus"></div>`;
      box.innerHTML = `<h3>Certificate</h3>${h}`;
    } catch (er) { box.innerHTML = `<h3>Certificate</h3>${U.notice(esc(er.message), "error")}`; }
  }
  L.actions.certRequest = async (t) => {
    const st = $("#certStatus"); U.busy(t, true);
    try {
      const r = await L.api.post("/certificates/request", { courseId: t.dataset.course });
      if (r.issued) { F.toast("Certificate issued! 🎉"); return certPanel(t.dataset.course); }
      try { const p = await L.api.post("/certificates/request/" + r.request.id + "/pay", {}); if (p.checkout && p.checkout.url) { location.href = p.checkout.url; return; } }
      catch (e) { if (e.code !== "PAYMENTS_UNAVAILABLE") throw e; }
      st.innerHTML = U.notice(`<b>Request received.</b> Online card payment is not available yet. Please contact us at the email on our <a href="#/contact">Contact page</a> quoting your name and course; once our team verifies your payment your certificate will be issued here automatically.`);
      U.busy(t, false);
    } catch (e) { st.innerHTML = U.notice(esc(e.message), "error"); U.busy(t, false); }
  };

  /* ---------------- lesson player ---------------- */
  async function lesson(slug, id) {
    const main = $("#main"); clearTimers();
    try {
      const d = await L.api.get("/learn/lessons/" + id);
      const l = d.lesson; document.title = l.title + " — The Fairy Folio";
      main.innerHTML = `${U.head(l.title, [{ label: "My dashboard", href: "#/dashboard" }, { label: "Course", href: "#/learn/" + slug }, { label: l.title }], "", l.moduleTitle)}
      <section class="section"><div class="container lms-lesson">
        <div class="lms-player" id="lmsPlayer"></div>
        <div class="lms-progress">${U.bar(d.progress.percent, "Lesson progress")}<span id="lmsPct">${d.progress.percent}% complete</span></div>
        <div id="lmsLessonStatus" aria-live="polite"></div>
        ${l.description ? `<p class="lead">${esc(l.description)}</p>` : ""}
        ${l.type === "reading" && l.content ? `<div class="lms-prose lms-reading">${l.content.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
        ${d.resources.length ? `<h3>Materials</h3><ul class="lms-list">${d.resources.map((r) => `<li>${r.kind === "link" ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)} ↗</a>` : `<a href="/api/learn/resources/${r.id}" download>${esc(r.title)}</a> <small>${esc(r.fileName)} · ${esc(U.size(r.sizeBytes))}</small>`}</li>`).join("")}</ul>` : ""}
        <div class="lms-actions"><a class="btn btn--ghost" href="#/learn/${esc(slug)}">← Course outline</a><span id="lmsNext"></span></div>
      </div></section>`;
      const status = $("#lmsLessonStatus"); const player = $("#lmsPlayer");
      const setPct = (p) => { $("#lmsPct").textContent = p + "% complete"; const i = $(".lms-progress .lms-bar i"); if (i) i.style.width = p + "%"; };
      const done = async (courseCompleted) => {
        status.innerHTML = U.notice(courseCompleted ? "🎉 Lesson complete — and you've finished the whole course!" : "✅ Lesson complete.", "ok");
        const out = await L.api.get("/learn/courses/" + encodeURIComponent(slug)).catch(() => null);
        $("#lmsNext").innerHTML = out && out.progress.nextLessonId && out.progress.nextLessonId !== id ? `<a class="btn btn--primary" href="#/learn/${esc(slug)}/lesson/${out.progress.nextLessonId}">Next lesson →</a>` : `<a class="btn btn--primary" href="#/learn/${esc(slug)}">Back to outline →</a>`;
      };
      if (d.progress.completed) done(false);

      if (l.type === "video") {
        if (d.playback.provider === "none") { player.innerHTML = `<div class="lms-placeholder"><div class="big">🎬</div><h3>Video coming soon</h3><p>This lesson's video hasn't been uploaded yet. Check back soon — your progress is safe.</p></div>`; return; }
        if (d.playback.provider === "bunny") {
          player.innerHTML = `<div class="lms-embed"><iframe src="${esc(d.playback.url)}" allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(l.title)}"></iframe></div>`;
          status.innerHTML = U.notice("Progress tracking for externally hosted video needs the player integration to be enabled by the site owner. Until then this lesson cannot be marked complete.", "info"); return;
        }
        player.innerHTML = `<video id="lmsVideo" controls controlsList="nodownload noplaybackrate" disablepictureinpicture playsinline preload="metadata" src="${esc(d.playback.url)}"></video>`;
        const v = $("#lmsVideo"); let last = -1, completed = d.progress.completed;
        v.addEventListener("contextmenu", (e) => e.preventDefault());
        v.addEventListener("loadedmetadata", () => { if (d.progress.resumePosition > 2 && d.progress.resumePosition < v.duration - 2) { v.currentTime = d.progress.resumePosition; status.innerHTML = U.notice("Resumed from " + Math.floor(d.progress.resumePosition / 60) + ":" + String(Math.floor(d.progress.resumePosition % 60)).padStart(2, "0") + ".", "info"); } });
        const beat = async () => {
          if (completed || v.paused && last === Math.floor(v.currentTime)) return;
          last = Math.floor(v.currentTime);
          try { const r = await L.api.post("/learn/lessons/" + id + "/heartbeat", { position: v.currentTime }); setPct(r.percent); if (r.completed && !completed) { completed = true; done(r.courseCompleted); } }
          catch (e) { status.innerHTML = U.notice(esc(e.message), "error"); }
        };
        timers.push(setInterval(() => { if (!v.paused) beat(); }, 10000));
        ["pause", "ended"].forEach((ev) => v.addEventListener(ev, beat));
        v.addEventListener("play", () => L.api.post("/learn/lessons/" + id + "/heartbeat", { position: v.currentTime }).catch(() => {}));
        if (!completed) status.innerHTML += `<p class="hint">Progress is tracked on our server while the video plays. Skipping ahead doesn't count — watch at least ${l.completionPercent}% to complete the lesson.</p>`;
      } else {
        player.innerHTML = `<div class="lms-readbar"><button class="btn btn--primary" id="lmsComplete" type="button" ${d.progress.completed ? "disabled" : ""}>Mark as complete</button><small>Available after about ${esc(U.dur(l.requiredSeconds) || l.requiredSeconds + " sec")} on this page.</small></div>`;
        if (!d.progress.completed) {
          const tick = () => { if (!document.hidden) L.api.post("/learn/lessons/" + id + "/heartbeat", {}).then((r) => setPct(r.percent)).catch(() => {}); };
          tick(); timers.push(setInterval(tick, 10000));
          $("#lmsComplete").addEventListener("click", async (e) => {
            U.busy(e.target, true);
            try { const r = await L.api.post("/learn/lessons/" + id + "/complete", {}); setPct(100); e.target.disabled = true; clearTimers(); done(r.courseCompleted); }
            catch (er) { status.innerHTML = U.notice(er.code === "LESSON_NOT_FINISHED" ? "Please spend a little more time on this lesson first, then try again." : esc(er.message), "error"); U.busy(e.target, false); }
          });
        }
      }
    } catch (e) { main.innerHTML = `<section class="section"><div class="container">${e.code === "LESSON_LOCKED" ? `<div class="empty"><div class="big">🔒</div><h2>This lesson is locked</h2><p>${esc(e.message)}</p><a class="btn btn--primary" href="#/learn/${esc(slug)}">Back to outline</a></div>` : U.fail(e)}</div></section>`; }
  }

  /* ---------------- quiz ---------------- */
  async function quiz(slug, id) {
    const main = $("#main");
    try {
      const d = await L.api.get("/learn/quizzes/" + id);
      const z = d.quiz; document.title = z.title + " — The Fairy Folio";
      const back = `#/learn/${esc(slug)}`;
      if (!d.questions.length) { main.innerHTML = `${U.head(z.title, [{ label: "Course", href: back }, { label: z.title }])}<section class="section"><div class="container"><div class="empty"><div class="big">📝</div><h2>Questions coming soon</h2><a class="btn btn--primary" href="${back}">Back to outline</a></div></div></section>`; return; }
      main.innerHTML = `${U.head(z.title, [{ label: "My dashboard", href: "#/dashboard" }, { label: "Course", href: back }, { label: z.title }], (z.description || "") + ` Pass mark ${z.passPercent}%.` + (z.attemptsRemaining != null ? ` Attempts left: ${z.attemptsRemaining}.` : ""))}
      <section class="section"><div class="container"><div class="form-card"><form id="quizForm" novalidate>
        ${d.questions.map((q, i) => `<fieldset class="lms-q"><legend><span>${i + 1}.</span> ${esc(q.prompt)}</legend>${q.options.map((o) => `<label class="lms-opt"><input type="radio" name="${q.id}" value="${o.id}"> <span>${esc(o.text)}</span></label>`).join("")}<div class="lms-fb" data-q="${q.id}" aria-live="polite"></div></fieldset>`).join("")}
        <button class="btn btn--primary" type="submit">Submit answers</button><div id="quizStatus" aria-live="polite"></div></form></div></div></section>`;
      $("#quizForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const answers = {}; $$("input:checked", e.target).forEach((i) => (answers[i.name] = i.value));
        if (Object.keys(answers).length < d.questions.length && !confirm("Some questions are unanswered and will be marked wrong. Submit anyway?")) return;
        const btn = $("button[type=submit]", e.target); U.busy(btn, true);
        try {
          const r = await L.api.post("/learn/quizzes/" + id + "/attempt", { answers });
          r.results.forEach((x) => { const fb = $(`.lms-fb[data-q="${x.questionId}"]`); if (fb) fb.innerHTML = `<span class="${x.isCorrect ? "ok" : "no"}">${x.isCorrect ? "✓ Correct" : "✗ Not correct"}</span>${x.explanation && (x.isCorrect || r.attempt.passed) ? " — " + esc(x.explanation) : ""}`;
            if (x.correctOptionId) { const inp = $(`input[value="${x.correctOptionId}"]`); if (inp) inp.closest("label").classList.add("is-correct"); } });
          $("#quizStatus").innerHTML = U.notice(`You scored <b>${r.attempt.percent}%</b> (pass mark ${r.attempt.passPercent}%). ${r.attempt.passed ? "🎉 Passed!" + (r.courseCompleted ? " You've completed the course!" : "") : "Not passed yet." + (r.attemptsRemaining === 0 ? " You have no attempts left — please contact us." : r.attemptsRemaining != null ? ` ${r.attemptsRemaining} attempt(s) left.` : " You can try again.")}`, r.attempt.passed ? "ok" : "info")
            + (r.attempt.passed ? `<a class="btn btn--primary" href="${back}">Back to outline →</a>` : r.attemptsRemaining === 0 ? "" : `<a class="btn btn--soft" href="#/learn/${esc(slug)}/quiz/${id}" data-retry>Try again</a>`);
          if (r.attempt.passed) btn.remove(); else U.busy(btn, false);
          const retry = $("[data-retry]"); if (retry) retry.addEventListener("click", (ev) => { ev.preventDefault(); quiz(slug, id); window.scrollTo(0, 0); });
        } catch (er) { $("#quizStatus").innerHTML = U.notice(esc(er.message), "error"); U.busy(btn, false); }
      });
    } catch (e) { main.innerHTML = `<section class="section"><div class="container">${U.fail(e)}<p><a class="btn btn--primary" href="#/learn/${esc(slug)}">Back to outline</a></p></div></section>`; }
  }

  /* ---------------- assignment ---------------- */
  async function assignment(slug, id) {
    const main = $("#main");
    try {
      const d = await L.api.get("/learn/assignments/" + id); const a = d.assignment;
      document.title = a.title + " — The Fairy Folio";
      main.innerHTML = `${U.head(a.title, [{ label: "My dashboard", href: "#/dashboard" }, { label: "Course", href: "#/learn/" + slug }, { label: a.title }], "", "Assignment")}
      <section class="section"><div class="container lms-two"><div>
        <div class="lms-prose"><h3>Instructions</h3>${(a.instructions || "No instructions provided.").split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("")}</div>
        <p class="hint">Maximum ${a.maxPoints} points · pass mark ${a.passPoints}${a.dueAt ? " · due " + esc(U.dateTime(a.dueAt)) + (a.allowLate ? " (late work accepted, marked late)" : "") : ""}</p>
        ${d.canSubmit ? `<div class="form-card"><form id="asgForm" novalidate><div class="field"><label for="as_f">Your file <span class="req">*</span></label><input id="as_f" name="file" type="file" required accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.pptx,.xlsx,.zip,.txt,.md,.csv"><div class="hint">Images, PDF, Office documents, ZIP or text. Large files are rejected.</div></div>
          <div class="field"><label for="as_n">Note to the reviewer (optional)</label><textarea id="as_n" name="note" maxlength="2000"></textarea></div><button class="btn btn--primary" type="submit">Submit assignment</button><div id="asStatus"></div></form></div>` : U.notice(d.status === "approved" ? "✅ This assignment has been approved." : "⏳ Your submission is waiting for review.", d.status === "approved" ? "ok" : "info")}
      </div><div><h3>Your submissions</h3>${d.submissions.length ? `<ul class="lms-list">${d.submissions.map((s) => `<li><b>Attempt ${s.attemptNo}</b> <small>${esc(U.dateTime(s.submittedAt))}${s.isLate ? " · late" : ""}</small>
        <span class="tag ${s.status === "approved" ? "tag--digital" : "tag--rose"}">${esc(s.status.replace("_", " "))}${s.grade != null ? " · " + s.grade + "/" + a.maxPoints : ""}</span>
        <small><a href="/api/learn/submissions/${s.id}/file" download>${esc(s.fileName)}</a></small>${s.feedback ? `<small>Feedback: “${esc(s.feedback)}”</small>` : ""}</li>`).join("")}</ul>` : `<p class="hint">Nothing submitted yet.</p>`}</div></div></section>`;
      const form = $("#asgForm");
      if (form) form.addEventListener("submit", async (e) => {
        e.preventDefault(); const f = $("#as_f").files[0]; const st = $("#asStatus");
        if (!f) { st.innerHTML = U.notice("Please choose a file.", "error"); return; }
        const fd = new FormData(); fd.append("note", $("#as_n").value); fd.append("file", f);
        const btn = $("button[type=submit]", form); U.busy(btn, true, "Uploading…");
        try { await L.api.post("/learn/assignments/" + id + "/submit", fd); F.toast("Submitted! We'll review it soon."); assignment(slug, id); }
        catch (er) { st.innerHTML = U.notice(esc(er.message), "error"); U.busy(btn, false); }
      });
    } catch (e) { main.innerHTML = `<section class="section"><div class="container">${U.fail(e)}</div></section>`; }
  }
})();
