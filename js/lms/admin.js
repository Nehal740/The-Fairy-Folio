/* Admin console (administrators only; every action is re-checked by the server). */
(function () {
  "use strict";
  const L = window.FF_LMS, F = window.FF, U = L.util, { $, $$, esc } = F;
  const A = L.api;
  const TABS = [["overview", "Overview"], ["courses", "Courses"], ["students", "Students"], ["reviews", "Assignment reviews"], ["coupons", "Coupons"], ["payments", "Payments"], ["certificates", "Certificates"], ["settings", "Settings"], ["audit", "Audit log"]];

  L.routes.admin = (parts) => U.requireAdmin(async () => {
    const [tab = "overview", id] = parts; const main = $("#main");
    document.title = "Admin — The Fairy Folio";
    main.innerHTML = `${U.head("Admin console", [{ label: "Home", href: "#/" }, { label: "Admin" }], "", "The Fairy Folio team")}<section class="section"><div class="container">
      <nav class="lms-tabs" aria-label="Admin sections">${TABS.map(([k, n]) => `<a href="#/admin/${k}" ${k === tab ? 'aria-current="page"' : ""}>${n}</a>`).join("")}</nav><div id="admBody"><div class="loading">Loading…</div></div></div></section>`;
    const body = $("#admBody");
    try { await (views[tab] || views.overview)(body, id); } catch (e) { body.innerHTML = U.fail(e); }
  });

  /* ---------- small UI toolkit ---------- */
  const table = (cols, rows, empty) => rows.length ? `<div class="lms-tablewrap"><table class="lms-table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="empty"><p>${empty || "Nothing here yet."}</p></div>`;
  const btn = (act, label, data, cls) => `<button type="button" class="btn ${cls || "btn--soft"} btn--sm" data-lms="${act}" ${Object.entries(data || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ")}>${label}</button>`;
  const reload = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const toLocalInput = (d) => { if (!d) return ""; const t = new Date(d); t.setMinutes(t.getMinutes() - t.getTimezoneOffset()); return t.toISOString().slice(0, 16); };

  function fieldHtml(f, v) {
    const val = v == null ? (f.default ?? "") : v; const id = "f_" + f.name;
    let input;
    if (f.type === "textarea") input = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 4}">${esc(val)}</textarea>`;
    else if (f.type === "select") input = `<select id="${id}" name="${f.name}">${f.options.map(([k, n]) => `<option value="${esc(k)}" ${String(k) === String(val) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
    else if (f.type === "checkbox") return `<div class="field"><label class="lms-check"><input type="checkbox" name="${f.name}" ${val ? "checked" : ""}> ${esc(f.label)}</label>${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ""}</div>`;
    else if (f.type === "datetime") input = `<input id="${id}" name="${f.name}" type="datetime-local" value="${esc(toLocalInput(val))}">`;
    else if (f.type === "file") input = `<input id="${id}" name="${f.name}" type="file" ${f.accept ? `accept="${f.accept}"` : ""}>`;
    else input = `<input id="${id}" name="${f.name}" type="${f.type || "text"}" value="${esc(val)}" ${f.step ? `step="${f.step}"` : ""} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ""}>`;
    return `<div class="field"><label for="${id}">${esc(f.label)}</label>${input}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ""}<div class="err" aria-live="polite"></div></div>`;
  }
  function readForm(form, fields) {
    const out = {}; const fd = new FormData(form);
    fields.forEach((f) => {
      if (f.type === "checkbox") out[f.name] = form.elements[f.name].checked;
      else if (f.type === "file") out[f.name] = form.elements[f.name].files[0] || null;
      else { let v = fd.get(f.name); if (f.type === "number") v = v === "" ? (f.nullable ? null : undefined) : Number(v); else if (f.type === "datetime") v = v ? new Date(v).toISOString() : null; else if (f.nullIfEmpty && v === "") v = null; out[f.name] = v; }
    });
    return out;
  }
  function formModal(title, fields, values, onSubmit, submitLabel) {
    F.openModal(`<h2 id="modalTitle">${esc(title)}</h2><form id="admForm" novalidate>${fields.map((f) => fieldHtml(f, values && values[f.name])).join("")}<button class="btn btn--primary" type="submit">${esc(submitLabel || "Save")}</button><div id="admFormStatus"></div></form>`);
    const form = $("#admForm");
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); const b = $("button[type=submit]", form); U.busy(b, true); U.fieldErrors(form, null);
      try { await onSubmit(readForm(form, fields)); F.closeOverlay($("#modalOverlay")); reload(); }
      catch (er) { U.fieldErrors(form, er); $("#admFormStatus").innerHTML = U.notice(esc(er.message), "error"); U.busy(b, false); }
    });
  }
  async function act(label, fn, confirmMsg) {
    if (confirmMsg && !confirm(confirmMsg)) return;
    try { await fn(); F.toast(label); reload(); } catch (e) { alert(e.message); }
  }
  const strip = (o) => { const r = {}; Object.entries(o).forEach(([k, v]) => { if (v !== undefined) r[k] = v; }); return r; };

  /* ---------- views ---------- */
  const views = {};

  views.overview = async (b) => {
    const o = await A.get("/admin/overview");
    b.innerHTML = `<div class="lms-stats">${[["students", "Students"], ["courses", "Active courses"], ["enrollments", "Enrolments"], ["completions", "Completions"], ["pendingReviews", "Assignments to review"], ["openCertificateRequests", "Open certificate requests"], ["certificatesIssued", "Certificates issued"]].map(([k, n]) => `<div><b>${o[k]}</b><span>${n}</span></div>`).join("")}<div><b>${esc(U.moneyPlain(o.revenueCents))}</b><span>Verified revenue</span></div></div>
      <p class="hint">Quick links: <a href="#/admin/reviews">review assignments</a> · <a href="#/admin/certificates">certificate requests</a> · <a href="#/admin/courses">manage courses</a></p>`;
  };

  /* --- courses list + editor --- */
  const courseFields = (cats) => [
    { name: "title", label: "Title" }, { name: "shortDescription", label: "Short description (catalogue card)" }, { name: "description", label: "Full description", type: "textarea", rows: 6 },
    { name: "objectivesText", label: "Learning objectives (one per line)", type: "textarea", rows: 4 },
    { name: "level", label: "Level", type: "select", options: [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]] },
    { name: "categoryId", label: "Category", type: "select", options: [["", "— none —"]].concat(cats.map((c) => [c.id, c.name])) },
    { name: "estimatedHours", label: "Estimated duration (hours)", type: "number", step: "0.5", nullable: true },
    { name: "priceMajor", label: "Price (major units, e.g. 49.00)", type: "number", step: "0.01", hint: "0 = free course. Coupons can reduce this." }, { name: "currency", label: "Currency (3 letters)" },
    { name: "certificateEnabled", label: "Offer a certificate for this course", type: "checkbox" },
    { name: "certificateInfo", label: "Certificate information shown to students", type: "textarea", rows: 2 },
    { name: "gateModules", label: "Next module unlocks only after this module's quizzes/assignments are passed", type: "checkbox" },
  ];
  const courseToVals = (c) => ({ ...c, objectivesText: (c.objectives || []).join("\n"), estimatedHours: c.estimatedMinutes ? c.estimatedMinutes / 60 : "", priceMajor: (c.priceCents || 0) / 100, categoryId: c.categoryId || "" });
  const courseFromVals = (v) => strip({ title: v.title, shortDescription: v.shortDescription, description: v.description, objectives: v.objectivesText.split("\n").map((s) => s.trim()).filter(Boolean), level: v.level,
    categoryId: v.categoryId || null, estimatedMinutes: v.estimatedHours == null ? null : Math.round(v.estimatedHours * 60), priceCents: Math.round((v.priceMajor || 0) * 100), currency: (v.currency || "USD").toUpperCase(), certificateEnabled: v.certificateEnabled, certificateInfo: v.certificateInfo, gateModules: v.gateModules });

  views.courses = async (b, id) => {
    if (id) return editor(b, id);
    const d = await A.get("/admin/courses");
    b.innerHTML = `<p>${btn("newCourse", "+ New course", {}, "btn--primary")}</p>${table(["Course", "Status", "Price", "Modules", "Enrolled", ""], d.courses.map((c) => [`<a href="#/admin/courses/${c.id}"><b>${esc(c.title)}</b></a>`, c.archived ? "Archived" : c.isPublished ? "✅ Published" : "Draft", esc(U.money(c.priceCents, c.currency)), c.modules, c.enrollments,
      `<a class="btn btn--soft btn--sm" href="#/admin/courses/${c.id}">Edit</a> ${btn("togglePublish", c.isPublished ? "Unpublish" : "Publish", { id: c.id, v: c.isPublished ? 0 : 1 })}`]), "No courses yet. Create your first one.")}`;
  };
  L.actions.newCourse = async () => { const cats = (await A.get("/admin/categories")).categories; formModal("New course", courseFields(cats), { level: "beginner", currency: "USD", priceMajor: 0, certificateEnabled: true }, async (v) => { const r = await A.post("/admin/courses", courseFromVals(v)); location.hash = "#/admin/courses/" + r.course.id; }, "Create course"); };
  L.actions.togglePublish = (t) => act("Updated.", () => A.patch("/admin/courses/" + t.dataset.id, { isPublished: t.dataset.v === "1" }));

  async function editor(b, id) {
    const [d, cats] = await Promise.all([A.get("/admin/courses/" + id), A.get("/admin/categories")]);
    const c = d.course; L.state.editing = { course: c, cats: cats.categories, tree: d };
    b.innerHTML = `<p><a href="#/admin/courses">← All courses</a></p><div class="lms-edhead"><div><h2>${esc(c.title)}</h2><span class="tag">${c.archived ? "Archived" : c.isPublished ? "Published" : "Draft"}</span> <span class="tag">${esc(U.money(c.priceCents, c.currency))}</span> <span class="tag">${c.enrollments ?? 0} enrolled</span></div>
      <div class="lms-btnrow">${btn("editCourse", "Edit details", {})} ${btn("uploadThumb", "Thumbnail", { id: c.id })} ${btn("togglePublish", c.isPublished ? "Unpublish" : "Publish", { id: c.id, v: c.isPublished ? 0 : 1 }, "btn--primary")}
      ${btn("archiveCourse", c.archived ? "Restore" : "Archive", { id: c.id, v: c.archived ? 0 : 1 })} ${btn("deleteCourse", "Delete", { id: c.id }, "btn--ghost")}</div></div>
      ${c.thumbnail ? `<img class="lms-thumb-prev" src="${esc(c.thumbnail)}" alt="Course thumbnail">` : ""}
      <p>${btn("addModule", "+ Add module", { id: c.id }, "btn--primary")} ${btn("addFinal", d.finalQuiz ? "Final assessment ✓" : "+ Final assessment", { id: c.id, q: d.finalQuiz ? d.finalQuiz.id : "" })}</p>
      ${d.modules.map((m, i) => `<div class="lms-modblock"><div class="lms-edhead"><h3>Module ${i + 1}: ${esc(m.title)}</h3><div class="lms-btnrow">${btn("editModule", "Edit", { id: m.id })} ${btn("delModule", "Delete", { id: m.id })}</div></div>
        <ul class="lms-rows">${m.lessons.map((l) => `<li class="lms-row"><span>${l.type === "video" ? "▶" : "📖"} <b>${esc(l.title)}</b> <small>${l.type === "video" ? (l.hasVideo ? "video: " + esc(l.videoProvider) + (l.videoSizeBytes ? " · " + U.size(l.videoSizeBytes) : "") : "no video yet") : "reading"}${l.required ? "" : " · optional"}${l.resources.length ? " · " + l.resources.length + " materials" : ""}</small></span>
          <span class="lms-btnrow">${btn("editLesson", "Edit", { id: l.id, m: m.id })}${l.type === "video" ? btn("videoLesson", "Video", { id: l.id }) : ""}${btn("resLesson", "Materials", { id: l.id })}${btn("delLesson", "Delete", { id: l.id })}</span></li>`).join("")}
        ${m.quizzes.map((z) => `<li class="lms-row"><span>📝 <b>${esc(z.title)}</b> <small>${z.questionCount} questions · pass ${z.passPercent}%</small></span><span class="lms-btnrow">${btn("editQuiz", "Settings", { id: z.id })}${btn("questions", "Questions", { id: z.id })}${btn("delQuiz", "Delete", { id: z.id })}</span></li>`).join("")}
        ${m.assignments.map((a) => `<li class="lms-row"><span>📎 <b>${esc(a.title)}</b> <small>assignment · pass ${a.passPoints}/${a.maxPoints}${a.dueAt ? " · due " + esc(U.date(a.dueAt)) : ""}</small></span><span class="lms-btnrow">${btn("editAsg", "Edit", { id: a.id })}${btn("delAsg", "Delete", { id: a.id })}</span></li>`).join("")}</ul>
        <div class="lms-btnrow">${btn("addLesson", "+ Lesson", { id: m.id })} ${btn("addQuiz", "+ Quiz", { id: m.id, c: c.id })} ${btn("addAsg", "+ Assignment", { id: m.id })}</div></div>`).join("")}
      ${d.finalQuiz ? `<div class="lms-modblock"><h3>Final assessment: ${esc(d.finalQuiz.title)} <small>${d.finalQuiz.questionCount} questions · pass ${d.finalQuiz.passPercent}%</small></h3><div class="lms-btnrow">${btn("editQuiz", "Settings", { id: d.finalQuiz.id })} ${btn("questions", "Questions", { id: d.finalQuiz.id })} ${btn("delQuiz", "Delete", { id: d.finalQuiz.id })}</div></div>` : ""}`;
  }
  const ed = () => L.state.editing;
  const find = (kind, id) => { const t = ed().tree; if (kind === "module") return t.modules.find((m) => m.id === id); const all = t.modules.flatMap((m) => m[kind]); if (kind === "quizzes" && t.finalQuiz) all.push(t.finalQuiz); return all.find((x) => x.id === id); };

  L.actions.editCourse = () => formModal("Course details", courseFields(ed().cats), courseToVals(ed().course), (v) => A.patch("/admin/courses/" + ed().course.id, courseFromVals(v)));
  L.actions.archiveCourse = (t) => act("Updated.", () => A.post(`/admin/courses/${t.dataset.id}/archive`, { archived: t.dataset.v === "1" }), t.dataset.v === "1" ? "Archive this course? It disappears from the catalogue; students keep their records." : null);
  L.actions.deleteCourse = (t) => act("Course deleted.", async () => { await A.del("/admin/courses/" + t.dataset.id); location.hash = "#/admin/courses"; }, "Permanently delete this course? (Only possible if nobody has enrolled.)");
  L.actions.uploadThumb = (t) => formModal("Course thumbnail", [{ name: "file", label: "Image (PNG, JPG or WebP)", type: "file", accept: "image/png,image/jpeg,image/webp" }], {}, async (v) => { if (!v.file) throw new Error("Choose an image."); const fd = new FormData(); fd.append("file", v.file); await A.post(`/admin/courses/${t.dataset.id}/thumbnail`, fd); }, "Upload");
  L.actions.addModule = (t) => formModal("New module", [{ name: "title", label: "Title" }, { name: "description", label: "Description", type: "textarea", rows: 3 }], {}, (v) => A.post(`/admin/courses/${t.dataset.id}/modules`, v));
  L.actions.editModule = (t) => formModal("Edit module", [{ name: "title", label: "Title" }, { name: "description", label: "Description", type: "textarea", rows: 3 }, { name: "position", label: "Order (lower first)", type: "number" }], find("module", t.dataset.id), (v) => A.patch("/admin/modules/" + t.dataset.id, strip(v)));
  L.actions.delModule = (t) => act("Module deleted.", () => A.del("/admin/modules/" + t.dataset.id), "Delete this module and everything inside it?");

  const lessonFields = [{ name: "title", label: "Title" }, { name: "type", label: "Type", type: "select", options: [["video", "Video lesson"], ["reading", "Reading lesson"]] }, { name: "description", label: "Short description", type: "textarea", rows: 2 },
    { name: "content", label: "Lesson text (for reading lessons; blank line = new paragraph)", type: "textarea", rows: 6 }, { name: "durationSeconds", label: "Video length in seconds", type: "number", nullable: true, hint: "Required for completion tracking of video lessons." },
    { name: "completionPercent", label: "% of video that must be watched", type: "number", default: 90 }, { name: "requiredSeconds", label: "Reading lessons: minimum seconds on the page", type: "number", default: 30 },
    { name: "position", label: "Order (lower first)", type: "number" }, { name: "required", label: "Mandatory for course completion", type: "checkbox", default: true }];
  L.actions.addLesson = (t) => formModal("New lesson", lessonFields.filter((f) => f.name !== "position"), { type: "video", completionPercent: 90, requiredSeconds: 30, required: true }, (v) => A.post(`/admin/modules/${t.dataset.id}/lessons`, strip(v)));
  L.actions.editLesson = (t) => formModal("Edit lesson", lessonFields, find("lessons", t.dataset.id), (v) => A.patch("/admin/lessons/" + t.dataset.id, strip(v)));
  L.actions.delLesson = (t) => act("Lesson deleted.", () => A.del("/admin/lessons/" + t.dataset.id), "Delete this lesson?");
  L.actions.videoLesson = (t) => {
    const l = find("lessons", t.dataset.id);
    F.openModal(`<h2 id="modalTitle">Video — ${esc(l.title)}</h2><p class="hint">Current: ${l.hasVideo ? esc(l.videoProvider) + (l.videoSizeBytes ? " · " + U.size(l.videoSizeBytes) : "") : "none (students see a “coming soon” placeholder)"}. Upload only video you own or are licensed to use (MP4 or WebM).</p>
      <form id="vidForm"><div class="field"><label for="vf">Upload your own video</label><input id="vf" type="file" accept="video/mp4,video/webm"></div><button class="btn btn--primary" type="submit">Upload</button><div id="vidSt"></div></form>
      <hr><form id="bunnyForm"><div class="field"><label for="bg">…or Bunny Stream video ID</label><input id="bg" placeholder="video GUID from your Bunny library"><div class="hint">Needs the BUNNY_* settings in server/.env. Tracking for hosted video requires the player integration (see docs).</div></div><button class="btn btn--soft" type="submit">Link Bunny video</button></form>
      ${l.hasVideo ? `<hr>${btn("rmVideo", "Remove video", { id: l.id }, "btn--ghost")}` : ""}`);
    $("#vidForm").addEventListener("submit", async (e) => { e.preventDefault(); const f = $("#vf").files[0]; if (!f) return; const fd = new FormData(); fd.append("file", f); const b = $("button", e.target); U.busy(b, true, "Uploading…"); try { await A.post(`/admin/lessons/${l.id}/video`, fd); F.closeOverlay($("#modalOverlay")); reload(); } catch (er) { $("#vidSt").innerHTML = U.notice(esc(er.message), "error"); U.busy(b, false); } });
    $("#bunnyForm").addEventListener("submit", async (e) => { e.preventDefault(); try { await A.put(`/admin/lessons/${l.id}/video-ref`, { provider: "bunny", ref: $("#bg").value.trim() }); F.closeOverlay($("#modalOverlay")); reload(); } catch (er) { alert(er.message); } });
  };
  L.actions.rmVideo = (t) => act("Video removed.", async () => { await A.del(`/admin/lessons/${t.dataset.id}/video`); F.closeOverlay($("#modalOverlay")); }, "Remove this lesson's video?");
  L.actions.resLesson = (t) => {
    const l = find("lessons", t.dataset.id);
    F.openModal(`<h2 id="modalTitle">Materials — ${esc(l.title)}</h2><ul class="lms-list">${l.resources.map((r) => `<li>${esc(r.title)} <small>${r.kind === "link" ? esc(r.url) : esc(r.fileName)}</small>${btn("delRes", "Remove", { id: r.id })}</li>`).join("") || "<li>No materials yet.</li>"}</ul>
      <form id="resForm"><div class="field"><label for="rt">Title</label><input id="rt"></div><div class="field"><label for="rf">File (PDF, image, Office, ZIP, text)</label><input id="rf" type="file"></div><div class="field"><label for="ru">…or an https:// link</label><input id="ru" placeholder="https://"></div><button class="btn btn--primary" type="submit">Add material</button><div id="resSt"></div></form>`);
    $("#resForm").addEventListener("submit", async (e) => { e.preventDefault(); const fd = new FormData(); fd.append("title", $("#rt").value); const f = $("#rf").files[0]; if (f) fd.append("file", f); else fd.append("url", $("#ru").value); try { await A.post(`/admin/lessons/${l.id}/resources`, fd); F.closeOverlay($("#modalOverlay")); reload(); } catch (er) { $("#resSt").innerHTML = U.notice(esc(er.message), "error"); } });
  };
  L.actions.delRes = (t) => act("Removed.", async () => { await A.del("/admin/resources/" + t.dataset.id); F.closeOverlay($("#modalOverlay")); }, "Remove this material?");

  const asgFields = [{ name: "title", label: "Title" }, { name: "instructions", label: "Instructions", type: "textarea", rows: 5 }, { name: "dueAt", label: "Deadline (optional)", type: "datetime" }, { name: "allowLate", label: "Accept late submissions (marked late)", type: "checkbox" },
    { name: "maxPoints", label: "Maximum points", type: "number", default: 100 }, { name: "passPoints", label: "Pass points (needed for approval)", type: "number", default: 50 }, { name: "mandatory", label: "Mandatory for completion", type: "checkbox", default: true }];
  L.actions.addAsg = (t) => formModal("New assignment", asgFields, { maxPoints: 100, passPoints: 50, mandatory: true }, (v) => A.post(`/admin/modules/${t.dataset.id}/assignments`, strip(v)));
  L.actions.editAsg = (t) => formModal("Edit assignment", asgFields, find("assignments", t.dataset.id), (v) => A.patch("/admin/assignments/" + t.dataset.id, strip(v)));
  L.actions.delAsg = (t) => act("Deleted.", () => A.del("/admin/assignments/" + t.dataset.id), "Delete this assignment?");

  const quizFields = [{ name: "title", label: "Title" }, { name: "description", label: "Description", type: "textarea", rows: 2 }, { name: "passPercent", label: "Pass mark (%)", type: "number", default: 70 }, { name: "maxAttempts", label: "Max attempts (blank = unlimited)", type: "number", nullable: true }, { name: "mandatory", label: "Mandatory for completion", type: "checkbox", default: true }];
  L.actions.addQuiz = (t) => formModal("New quiz", quizFields, { passPercent: 70, mandatory: true }, (v) => A.post(`/admin/courses/${t.dataset.c}/quizzes`, strip({ ...v, kind: "module", moduleId: t.dataset.id })));
  L.actions.addFinal = (t) => t.dataset.q ? F.toast("This course already has a final assessment.") : formModal("Final assessment", quizFields.slice(0, 4), { title: "Final assessment", passPercent: 70 }, (v) => A.post(`/admin/courses/${t.dataset.id}/quizzes`, strip({ ...v, kind: "final" })));
  L.actions.editQuiz = (t) => formModal("Quiz settings", quizFields, find("quizzes", t.dataset.id), (v) => A.patch("/admin/quizzes/" + t.dataset.id, strip(v)));
  L.actions.delQuiz = (t) => act("Deleted.", () => A.del("/admin/quizzes/" + t.dataset.id), "Delete this quiz?");

  /* question editor */
  L.actions.questions = async (t) => {
    const d = await A.get("/admin/quizzes/" + t.dataset.id); const id = t.dataset.id;
    const qHtml = (q, i) => `<fieldset class="lms-qed" data-q><legend>Question ${i + 1}</legend><button type="button" class="btn btn--ghost btn--sm" data-lms="qRemove">Remove</button>
      <div class="field"><label>Question</label><input class="q-prompt" value="${esc(q.prompt)}"></div><div class="field"><label>Type</label><select class="q-kind"><option value="mcq" ${q.kind === "mcq" ? "selected" : ""}>Multiple choice</option><option value="true_false" ${q.kind === "true_false" ? "selected" : ""}>True / False</option></select></div>
      <div class="q-opts">${q.options.map((o, k) => `<label class="lms-optrow"><input type="radio" name="c_${i}" ${o.isCorrect ? "checked" : ""}><input class="q-opt" value="${esc(o.text)}"></label>`).join("")}</div>
      <button type="button" class="btn btn--soft btn--sm" data-lms="qOpt">+ Option</button><div class="field"><label>Explanation (shown after passing)</label><input class="q-exp" value="${esc(q.explanation || "")}"></div></fieldset>`;
    F.openModal(`<h2 id="modalTitle">Questions — ${esc(d.quiz.title)}</h2>${d.attemptCount ? U.notice("Students have attempted this quiz, so its questions are locked.", "error") : ""}
      <p class="hint">Select the radio next to the correct answer. Exactly one correct answer per question.</p><div id="qList">${d.questions.map(qHtml).join("")}</div>
      <p>${btn("qAdd", "+ Question", {})} ${btn("qAddTF", "+ True/False", {})}</p><button class="btn btn--primary" type="button" id="qSave" ${d.attemptCount ? "disabled" : ""}>Save questions</button><div id="qSt"></div>`);
    $("#modalBox").classList.add("modal--lg");
    const list = $("#qList"); let n = d.questions.length + 100;
    const add = (tf) => { const q = tf ? { prompt: "", kind: "true_false", options: [{ text: "True", isCorrect: true }, { text: "False", isCorrect: false }] } : { prompt: "", kind: "mcq", options: [{ text: "", isCorrect: true }, { text: "", isCorrect: false }, { text: "", isCorrect: false }] }; const w = document.createElement("div"); w.innerHTML = qHtml(q, n++); list.appendChild(w.firstChild); };
    L.actions.qAdd = () => add(false); L.actions.qAddTF = () => add(true);
    L.actions.qRemove = (b) => b.closest("[data-q]").remove();
    L.actions.qOpt = (b) => { const f = b.closest("[data-q]"); const r = $(".q-opts input[type=radio]", f); const row = document.createElement("label"); row.className = "lms-optrow"; row.innerHTML = `<input type="radio" name="${r.name}"><input class="q-opt" value="">`; $(".q-opts", f).appendChild(row); };
    $("#qSave").addEventListener("click", async () => {
      const questions = $$("[data-q]", list).map((f) => ({ prompt: $(".q-prompt", f).value.trim(), kind: $(".q-kind", f).value, explanation: $(".q-exp", f).value.trim(),
        options: $$(".lms-optrow", f).map((r) => ({ text: $(".q-opt", r).value.trim(), isCorrect: $("input[type=radio]", r).checked })).filter((o) => o.text) }));
      try { await A.put(`/admin/quizzes/${id}/questions`, { questions }); F.closeOverlay($("#modalOverlay")); F.toast("Questions saved."); reload(); }
      catch (e) { $("#qSt").innerHTML = U.notice(esc(e.message) + (e.details ? "<br>" + Object.values(e.details).map(esc).join("<br>") : ""), "error"); }
    });
  };

  /* --- students --- */
  views.students = async (b, id) => {
    if (id) {
      const d = await A.get("/admin/students/" + id); const s = d.student; const courses = (await A.get("/admin/courses")).courses.filter((c) => !c.archived);
      b.innerHTML = `<p><a href="#/admin/students">← All students</a></p><h2>${esc(s.fullName)}</h2><p>${esc(s.email)} · joined ${esc(U.date(s.createdAt))} · ${s.isActive ? "Active" : "Deactivated"} ${btn("toggleStudent", s.isActive ? "Deactivate" : "Activate", { id: s.id, v: s.isActive ? 0 : 1 })}</p>
        <h3>Enrolments</h3>${table(["Course", "Status", "Source", "Lessons done", "Enrolled", ""], d.enrollments.map((e) => [esc(e.course), esc(e.status), esc(e.source), e.lessonsDone, esc(U.date(e.enrolledAt)), e.status !== "completed" ? btn("enrStatus", e.status === "active" ? "Suspend" : "Reactivate", { id: e.id, v: e.status === "active" ? "suspended" : "active" }) : ""]), "Not enrolled in any course.")}
        <p><label for="enSel" class="sr-only">Course</label><select id="enSel">${courses.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select> ${btn("enrollStudent", "Enrol student", { id: s.id })}</p>
        <h3>Payments</h3>${table(["Purpose", "Provider", "Amount", "Status", "Date"], d.payments.map((p) => [esc(p.purpose), esc(p.provider), esc(U.moneyPlain(p.amountCents, p.currency)), esc(p.status), esc(U.date(p.createdAt))]), "No payments.")}`;
      return;
    }
    const d = await A.get("/admin/students");
    b.innerHTML = `<form id="stSearch" class="lms-filters"><label class="sr-only" for="stq">Search</label><input id="stq" type="search" placeholder="Search name or email"><button class="btn btn--soft btn--sm">Search</button></form>
      <div id="stRows">${studentTable(d.students)}</div>`;
    $("#stSearch").addEventListener("submit", async (e) => { e.preventDefault(); $("#stRows").innerHTML = studentTable((await A.get("/admin/students?q=" + encodeURIComponent($("#stq").value))).students); });
  };
  const studentTable = (rows) => table(["Name", "Email", "Enrolled", "Completed", "Status", ""], rows.map((s) => [`<b>${esc(s.fullName)}</b>`, esc(s.email), s.enrollments, s.completed, s.isActive ? "Active" : "Deactivated", `<a class="btn btn--soft btn--sm" href="#/admin/students/${s.id}">View</a>`]), "No students found.");
  L.actions.toggleStudent = (t) => act("Updated.", () => A.patch("/admin/students/" + t.dataset.id, { isActive: t.dataset.v === "1" }));
  L.actions.enrStatus = (t) => act("Updated.", () => A.patch("/admin/enrollments/" + t.dataset.id, { status: t.dataset.v }));
  L.actions.enrollStudent = (t) => act("Student enrolled.", () => A.post("/admin/enrollments", { userId: t.dataset.id, courseId: $("#enSel").value }));

  /* --- submissions review --- */
  views.reviews = async (b) => {
    const d = await A.get("/admin/submissions"); L.state.subs = d.submissions;
    b.innerHTML = table(["Student", "Course / assignment", "Attempt", "Status", "Submitted", ""], d.submissions.map((s) => [`${esc(s.student)}<br><small>${esc(s.email)}</small>`, `${esc(s.course)}<br><small>${esc(s.assignment)}</small>`, s.attemptNo + (s.isLate ? " (late)" : ""), esc(s.status.replace("_", " ")) + (s.grade != null ? ` · ${s.grade}/${s.maxPoints}` : ""), esc(U.dateTime(s.submittedAt)), btn("review", s.status === "submitted" ? "Review" : "Re-open", { id: s.id }, s.status === "submitted" ? "btn--primary" : "btn--soft")]), "No submissions yet.");
  };
  L.actions.review = (t) => {
    const s = L.state.subs.find((x) => x.id === t.dataset.id);
    F.openModal(`<h2 id="modalTitle">Review: ${esc(s.assignment)}</h2><p>${esc(s.student)} · attempt ${s.attemptNo}${s.isLate ? " · <b>late</b>" : ""}</p>${s.note ? `<p><i>“${esc(s.note)}”</i></p>` : ""}<p><a class="btn btn--soft btn--sm" href="/api/admin/submissions/${s.id}/file" download>Download ${esc(s.fileName)}</a></p>
      <form id="rvForm"><div class="field"><label for="rv_g">Grade (0–${s.maxPoints}; ${s.passPoints}+ needed to approve)</label><input id="rv_g" type="number" min="0" max="${s.maxPoints}" value="${s.grade ?? ""}"></div><div class="field"><label for="rv_f">Feedback to student</label><textarea id="rv_f" rows="4">${esc(s.feedback || "")}</textarea></div>
      <button class="btn btn--primary" type="submit" data-s="approved">Approve</button> <button class="btn btn--soft" type="button" id="rvRev">Request changes</button><div id="rvSt"></div></form>`);
    const send = async (status) => { try { const g = $("#rv_g").value; await A.post(`/admin/submissions/${s.id}/review`, { status, grade: g === "" ? null : Number(g), feedback: $("#rv_f").value }); F.closeOverlay($("#modalOverlay")); F.toast("Review saved."); reload(); } catch (e) { $("#rvSt").innerHTML = U.notice(esc(e.message), "error"); } };
    $("#rvForm").addEventListener("submit", (e) => { e.preventDefault(); send("approved"); }); $("#rvRev").addEventListener("click", () => send("needs_revision"));
  };

  /* --- coupons --- */
  const couponFields = (courses) => [{ name: "code", label: "Code", hint: "Letters, numbers, dashes. Stored in capitals." }, { name: "description", label: "Description (internal)" },
    { name: "discountType", label: "Discount type", type: "select", options: [["percent", "Percent off"], ["fixed", "Fixed amount off"]] }, { name: "discountValue", label: "Value (percent 1–100, or fixed amount in cents)", type: "number", hint: "100 percent = free course. Fixed: 1000 = 10.00." },
    { name: "startsAt", label: "Starts (optional)", type: "datetime" }, { name: "expiresAt", label: "Expires (optional)", type: "datetime" }, { name: "maxRedemptions", label: "Total usage limit (blank = unlimited)", type: "number", nullable: true },
    { name: "perUserLimit", label: "Uses per student", type: "number", default: 1 }, { name: "isActive", label: "Active", type: "checkbox", default: true },
    { name: "courseIds", label: "Applies to", type: "select", options: [["", "All courses"]].concat(courses.map((c) => [c.id, c.title])) }];
  views.coupons = async (b) => {
    const [d, cs] = await Promise.all([A.get("/admin/coupons"), A.get("/admin/courses")]); L.state.coupons = d.coupons; L.state.courses = cs.courses;
    b.innerHTML = `<p>${btn("newCoupon", "+ New coupon", {}, "btn--primary")}</p>${table(["Code", "Discount", "Window", "Used", "Courses", "Active", ""], d.coupons.map((c) => [`<b>${esc(c.code)}</b>`, c.discountType === "percent" ? c.discountValue + "%" : esc(U.moneyPlain(c.discountValue)), `${esc(c.startsAt ? U.date(c.startsAt) : "—")} → ${esc(c.expiresAt ? U.date(c.expiresAt) : "—")}`, `${c.redemptions}${c.maxRedemptions ? " / " + c.maxRedemptions : ""}`, c.courseIds.length ? c.courseIds.length + " selected" : "All", c.isActive ? "✅" : "—", `${btn("editCoupon", "Edit", { id: c.id })} ${btn("delCoupon", "Delete", { id: c.id })}`]), "No coupons yet. Example: FAIRYFREE100 → 100% off.")}`;
  };
  const couponBody = (v) => { const o = strip(v); const cid = o.courseIds; delete o.courseIds; if (o.code) o.code = o.code.trim(); o.courseIds = cid ? [cid] : []; return o; };
  L.actions.newCoupon = () => formModal("New coupon", couponFields(L.state.courses), { discountType: "percent", discountValue: 100, perUserLimit: 1, isActive: true, courseIds: "" }, (v) => A.post("/admin/coupons", couponBody(v)), "Create coupon");
  L.actions.editCoupon = (t) => { const c = L.state.coupons.find((x) => x.id === t.dataset.id); formModal("Edit coupon", couponFields(L.state.courses).filter((f) => f.name !== "code"), { ...c, courseIds: c.courseIds[0] || "" }, (v) => { const o = couponBody(v); return A.patch("/admin/coupons/" + c.id, o); }); };
  L.actions.delCoupon = (t) => act("Deleted.", () => A.del("/admin/coupons/" + t.dataset.id), "Delete this coupon? (Used coupons can only be deactivated.)");

  /* --- payments --- */
  views.payments = async (b) => {
    const d = await A.get("/admin/payments");
    b.innerHTML = `<p class="hint">Payments become “succeeded” only after server-side verification with the gateway (or an admin-recorded offline payment). Online card payments need a configured provider — see docs/PAYMENTS_BANK_ALFALAH.md.</p>${table(["Student", "Purpose", "Provider", "Order / ref", "Amount", "Status", "Date", ""], d.payments.map((p) => [`${esc(p.student)}<br><small>${esc(p.email)}</small>`, esc(p.purpose) + (p.course ? `<br><small>${esc(p.course)}</small>` : ""), esc(p.provider), `<small>${esc(p.merchantOrderId)}${p.providerRef ? "<br>" + esc(p.providerRef) : ""}</small>`, esc(U.moneyPlain(p.amountCents, p.currency)), esc(p.status) + (p.failureReason ? `<br><small>${esc(p.failureReason)}</small>` : ""), esc(U.date(p.createdAt)),
      p.status === "succeeded" ? btn("refundMark", "Mark refund pending", { id: p.id, s: "refund_pending" }) : p.status === "refund_pending" ? btn("refundMark", "Mark refunded", { id: p.id, s: "refunded" }) : ""]), "No payments recorded.")}`;
  };
  L.actions.refundMark = (t) => act("Updated.", () => A.post(`/admin/payments/${t.dataset.id}/refund-status`, { status: t.dataset.s }), "Record this refund status? (This only updates our records; refund the money through your bank/gateway.)");

  /* --- certificates --- */
  views.certificates = async (b) => {
    const [rq, cs, tp] = await Promise.all([A.get("/admin/certificate-requests"), A.get("/admin/certificates"), A.get("/admin/certificate-template")]); L.state.tpl = tp.template;
    b.innerHTML = `<h3>Certificate requests</h3>${table(["Student", "Course", "Fee", "Status", "Requested", ""], rq.requests.map((r) => [`${esc(r.student)}<br><small>${esc(r.email)}</small>`, esc(r.course), esc(U.moneyPlain(r.priceCents, r.currency)), esc(r.status.replace("_", " ")), esc(U.date(r.createdAt)),
      ["requested", "payment_pending"].includes(r.status) ? `${btn("recordPay", "Record verified payment", { id: r.id }, "btn--primary")} ${btn("rejectReq", "Reject", { id: r.id })}` : ""]), "No requests.")}
      <h3 style="margin-top:36px">Issued certificates</h3>${table(["ID", "Student", "Course", "Issued", "Status", ""], cs.certificates.map((c) => [`<code>${esc(c.publicId)}</code>`, esc(c.student), esc(c.course), esc(U.date(c.issuedAt)), esc(c.status), c.status === "valid" ? `<a class="btn btn--soft btn--sm" href="#/verify/${esc(c.publicId)}">Verify page</a> ${btn("revokeCert", "Revoke", { id: c.publicId })}` : ""]), "None issued yet.")}
      <h3 style="margin-top:36px">Certificate template</h3><p>${btn("editTemplate", "Edit wording, colours, signatory", {}, "btn--primary")}</p><p class="hint">The layout uses the Fairy Folio logo. Add the signatory's name/title here; a handwritten signature image is a manual step (see docs/OWNER_ACTION_LIST.md).</p>`;
  };
  L.actions.recordPay = (t) => formModal("Record verified payment", [{ name: "reference", label: "Payment reference (bank transfer ID, receipt no.)" }, { name: "note", label: "Note (optional)" }], {}, (v) => A.post(`/admin/certificate-requests/${t.dataset.id}/record-payment`, v), "Record & issue certificate");
  L.actions.rejectReq = (t) => act("Rejected.", () => A.post(`/admin/certificate-requests/${t.dataset.id}/reject`, {}), "Reject this request?");
  L.actions.revokeCert = (t) => formModal("Revoke certificate", [{ name: "reason", label: "Reason (kept in the audit log)" }], {}, (v) => A.post(`/admin/certificates/${t.dataset.id}/revoke`, v), "Revoke");
  L.actions.editTemplate = () => formModal("Certificate template", [{ name: "heading", label: "Heading" }, { name: "preText", label: "Text before the name" }, { name: "postText", label: "Text after the name" }, { name: "footerText", label: "Footer text" }, { name: "signatoryName", label: "Signatory name" }, { name: "signatoryTitle", label: "Signatory title" },
    { name: "primaryColor", label: "Primary colour (#RRGGBB)" }, { name: "accentColor", label: "Accent colour" }, { name: "backgroundColor", label: "Background colour" }, { name: "showLogo", label: "Show logo", type: "checkbox" }], L.state.tpl.config, (v) => A.put("/admin/certificate-template", strip(v)));

  /* --- settings, audit --- */
  views.settings = async (b) => {
    const d = (await A.get("/admin/settings")).certificate;
    b.innerHTML = `<div class="form-card" style="max-width:560px"><h3>Certificate fee</h3><form id="stForm"><div class="field"><label for="st_p">Price (major units, e.g. 20.00)</label><input id="st_p" type="number" min="0" step="0.01" value="${(d.priceCents / 100).toFixed(2)}"><div class="hint">Set to 0 to issue certificates free of charge. Existing open requests keep the price they were created with.</div></div>
      <div class="field"><label for="st_c">Currency</label><input id="st_c" maxlength="3" value="${esc(d.currency)}"></div><button class="btn btn--primary" type="submit">Save</button><div id="stSt"></div></form></div>`;
    $("#stForm").addEventListener("submit", async (e) => { e.preventDefault(); try { await A.put("/admin/settings", { certificatePriceCents: Math.round(Number($("#st_p").value) * 100), certificateCurrency: $("#st_c").value }); $("#stSt").innerHTML = U.notice("Saved.", "ok"); } catch (er) { $("#stSt").innerHTML = U.notice(esc(er.message), "error"); } });
  };
  views.audit = async (b) => { const d = await A.get("/admin/audit"); b.innerHTML = table(["When", "Who", "Action", "Target"], d.entries.map((e) => [esc(U.dateTime(e.created_at)), esc(e.email || "system"), `<code>${esc(e.action)}</code>`, esc((e.entity || "") + " " + (e.entity_id || ""))]), "No entries."); };
})();
