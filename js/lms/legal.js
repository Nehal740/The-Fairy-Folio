/* Public certificate verification + legal pages (DRAFT text — must be reviewed by the owner / a lawyer). */
(function () {
  "use strict";
  const L = window.FF_LMS, F = window.FF, U = L.util, { $, esc } = F;
  const EMAIL = (window.FF_CONFIG && window.FF_CONFIG.email) || "thefairyfolio@gmail.com";

  /* ---------- #/verify/:id (no login) ---------- */
  L.routes.verify = (parts) => {
    const id = (parts[0] || "").toUpperCase();
    return { title: "Verify a certificate — The Fairy Folio", html: `${U.head("Verify a certificate", [{ label: "Home", href: "#/" }, { label: "Verify a certificate" }], "Check that a Fairy Folio certificate is genuine.")}
      <section class="section"><div class="container" style="max-width:720px">
        <form class="form-card" id="vfForm" novalidate><div class="field"><label for="vf_id">Certificate ID</label><input id="vf_id" value="${esc(id)}" placeholder="FF-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters"></div><button class="btn btn--primary" type="submit">Verify</button></form>
        <div id="vfResult" aria-live="polite" style="margin-top:24px"></div></div></section>`,
      after() {
        const run = async (v) => {
          const out = $("#vfResult"); if (!v) { out.innerHTML = ""; return; }
          out.innerHTML = `<div class="loading">Checking…</div>`;
          try {
            const r = await fetch("/api/verify/" + encodeURIComponent(v.trim()));
            if (!(r.headers.get("content-type") || "").includes("json")) throw Object.assign(new Error("offline"), { offline: true });
            const d = await r.json();
            if (r.status === 404) out.innerHTML = `<div class="lms-verify lms-verify--bad"><h2>❌ Not found</h2><p>No certificate with this ID exists. Check for typing mistakes.</p></div>`;
            else out.innerHTML = `<div class="lms-verify ${d.valid ? "lms-verify--ok" : "lms-verify--bad"}"><h2>${d.valid ? "✅ Genuine certificate" : "⚠️ This certificate has been revoked"}</h2>
              <dl><dt>Awarded to</dt><dd>${esc(d.studentName)}</dd><dt>Course</dt><dd>${esc(d.courseTitle)}</dd><dt>Completed</dt><dd>${esc(U.date(d.completedAt))}</dd><dt>Issued</dt><dd>${esc(U.date(d.issuedAt))}</dd><dt>Certificate ID</dt><dd>${esc(d.certificateId)}</dd></dl>
              <p class="hint">Issued by The Fairy Folio. Only the name, course and dates are shown publicly.</p></div>`;
          } catch (e) { out.innerHTML = U.offlineBox(); }
        };
        $("#vfForm").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#vf_id").value.trim(); if (v) { history.replaceState(null, "", "#/verify/" + encodeURIComponent(v.toUpperCase())); run(v); } });
        if (id) run(id);
      } };
  };

  /* ---------- legal ---------- */
  const DRAFT = `<div class="lms-draft" role="note"><b>⚠ Draft for owner review.</b> This page was drafted as a starting point and is <b>not legal advice</b>. The Fairy Folio's owner must review and adapt it (ideally with a lawyer familiar with the laws that apply to you and your students) before launch. Items in [square brackets] must be filled in.</div>`;
  const P = (t) => `<p>${t}</p>`;
  const sections = {
    privacy: ["Privacy Policy", [
      ["Who we are", P(`The Fairy Folio ("we") runs this website and its online learning platform. Contact: <a href="mailto:${esc(EMAIL)}">${esc(EMAIL)}</a>. [Registered business name and address].`)],
      ["What we collect", P("Account data (name, email, a password stored only as a salted hash), optional profile details (phone, country), learning data (enrolments, lesson progress, quiz results, assignment files and grades), certificate and payment records (amount, status, reference — never full card numbers, which are handled by the payment provider), and technical data needed for security (IP address in security logs, session cookie).")],
      ["How we use it", P("To provide your courses, track your progress, review assignments, issue and verify certificates, process payments, send service emails (enrolment, results, certificates, password resets), keep the platform secure and meet legal duties. We do not sell your data.")],
      ["Public certificate verification", P("A certificate's public page shows only the holder's name, course title, completion and issue dates and the certificate ID. It never shows your email or any other detail.")],
      ["Cookies", P("We use one essential, HTTP-only session cookie to keep you signed in. We do not use advertising cookies in the learning platform. [Review if you add analytics.]")],
      ["Sharing", P("With service providers that run the platform for us (hosting, email, video hosting, payment processing) under appropriate terms: [list your actual providers], or where required by law.")],
      ["Retention & your rights", P("We keep learning and certificate records while your account is active and as long as needed to verify certificates and meet legal duties. You may ask to access, correct or delete your data by emailing us. [Add retention periods and the rights required in your jurisdiction.]")],
      ["Security", P("Passwords are hashed; access is controlled by roles; uploads are validated; connections should use HTTPS. No system is perfectly secure; tell us promptly if you suspect misuse.")]]],
    terms: ["Terms & Conditions", [
      ["Using the platform", P("You must provide accurate details, keep your password secret and not share your account. Course content is for your personal learning only.")],
      ["Course content & intellectual property", P("All course material is owned by or licensed to The Fairy Folio. You may not copy, redistribute, record or resell it. Please do not upload material you do not have the right to share.")],
      ["Enrolment & fees", P("Course prices are shown before you enrol. Promotional coupons are validated on our server and may have limits and expiry dates. [State your fee and access-duration rules.]")],
      ["Progress & completion", P("Lessons are completed only by genuinely finishing them. Course completion requires all mandatory lessons, quizzes and assignments. We may investigate and correct records that were obtained through misuse.")],
      ["Certificates", P("Certificates are a separate paid service and are issued only after completion and verified payment. See the Certificate Policy.")],
      ["Acceptable use", P("No attempts to access other users' data, bypass progress tracking, overload or attack the platform. We may suspend accounts that break these rules.")],
      ["Liability & changes", P("[Add limitation of liability, governing law and dispute terms appropriate to your location.] We may update these terms; continued use means acceptance.")]]],
    "refund-policy": ["Refund Policy", [
      ["Courses", P("[Decide and state: e.g. refunds within X days of enrolment if less than Y% of the course has been completed.] Free and 100%-discount enrolments have nothing to refund.")],
      ["Certificates", P("Certificate fees are [non-refundable once the certificate has been issued]. If a payment was taken but no certificate was issued, or you were charged twice, contact us for a refund.")],
      ["How refunds work", P(`Email <a href="mailto:${esc(EMAIL)}">${esc(EMAIL)}</a> with your account email and payment reference. Approved refunds are returned to the original payment method; timing depends on the bank. [State your timeframe.]`)]]],
    "course-policy": ["Course Policy", [
      ["Our material", P("Fairy Folio courses use only material created by us or properly licensed to us. We do not host pirated or copyrighted third-party videos.")],
      ["How progress works", P("Lessons unlock in order. Video lessons are completed by watching them; we record playback progress on our server so you can resume later. Reading lessons need a minimum time on the page. You cannot mark an unfinished lesson as complete.")],
      ["Quizzes & assignments", P("Quizzes are auto-marked and have a pass mark and (for some) an attempt limit. Assignments are reviewed by our team, who may approve your work or ask for changes. Respect deadlines shown on each assignment.")],
      ["Screen recording", P("We ask students not to record or redistribute lessons. Technology cannot fully prevent screen recording, so this relies on your honesty and our Terms.")],
      ["Access", P("[State how long you keep access after enrolling.]")]]],
    "certificate-policy": ["Certificate Policy", [
      ["Eligibility", P("A certificate can be requested only after you have completed every mandatory lesson, quiz and assignment, including any final assessment. This is checked by our server, not by the browser.")],
      ["Fee", P("The certificate is a separate optional service. The current fee is shown on the course page and in your course outline; it can change but the price shown when you request is the price you pay.")],
      ["Issuing", P("A certificate is issued only after your payment has been verified with the payment provider (or recorded by our team for an approved offline payment). Seeing a 'success' page is not proof of payment.")],
      ["What it contains", P("Your name as on your profile at completion, the course title, completion date, a unique certificate ID, a verification link and a QR code. Check your profile name before you request it.")],
      ["Verification & revocation", P("Anyone can verify a certificate on our verification page using its ID. We may revoke a certificate issued in error or obtained dishonestly; revoked certificates show as invalid.")],
      ["Sharing", P("You may share your certificate and add it to LinkedIn using the verification link. Certificates do not represent accreditation by any external awarding body unless stated.")]]],
  };
  Object.keys(sections).forEach((key) => {
    L.routes[key] = () => {
      const [title, secs] = sections[key];
      return U.page(title, `${U.head(title, [{ label: "Home", href: "#/" }, { label: title }])}<section class="section"><div class="container lms-legal">${DRAFT}${secs.map(([h, b]) => `<h2>${esc(h)}</h2>${b}`).join("")}
        <p class="hint">Questions? <a href="#/contact">Contact us</a>.</p></div></section>`);
    };
  });
})();
