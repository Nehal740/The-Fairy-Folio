# Fairy Folio LMS — Phase 1 & 2: Project Analysis and Architecture

This document covers **Phase 1** (inspection of the existing project) and **Phase 2** (design system and implementation architecture) from the master development prompt.

---

## Phase 1 — What was inspected

The uploaded archive `The Fairy Folio Website - Copy.zip` contained four things:

| Item | What it is |
|---|---|
| `The-Fairy-Folio-main/` | Clean copy of the site's `main` branch (GitHub download). Has the upgraded design: splash screen, animated mobile drawer, scrolling services marquee, scroll progress bar. |
| `The-Fairy-Folio-main/The-Fairy-Folio-main/` | An accidental duplicate of the same folder nested inside itself. Ignored. |
| `the-fairy-folio/` | Your local git working copy (remote `Nehal740/The-Fairy-Folio`). **Currently broken — see below.** |
| `The_Fairy_Folio_Website_Content_Request.docx`, SRS PDF, logo | Reference material. |

### Findings that matter

1. **There is no React, Node, Express, database or build tooling.** The site is a static, framework-free single-page app:
   plain `index.html` + `css/styles.css` + `js/app.js` (hash router, ~830 lines) + `js/data.js` (all content) + `js/art.js` (SVG placeholder art). No `package.json`.
   It opens by double-clicking `index.html` or via VS Code Live Server.
2. **Routing:** hash-based (`#/category/…`, `#/shop`, `#/careers`). Each page is a function in a `pages` object returning `{ title, html, after() }`.
3. **Existing Career & Internship section:** `#/careers`. It currently contains an introduction, three opportunity cards (Illustrators / Interns / Collaborators), a "no openings" notice, and a general interest form (no file uploads). There is no learning content.
4. **Your local working copy is in an inconsistent state** (uncommitted):
   - ~110 lines of CSS ("FAIRYTALE AGENCY UPGRADES") were pasted straight into `index.html` without a `<style>` tag, so they render as visible text on the page.
   - `index.html` contains the splash-screen markup, but `js/app.js` and `css/styles.css` in that folder are older and lack the splash code, so the splash screen never dismisses and the site is covered/unstyled.
   - I rendered all three versions: the working copy is broken; the committed version and the GitHub copy work.
5. **Committed vs GitHub copy:** the committed version (`2daa324`) adds your real email (`thefairyfolio@gmail.com`), the Instagram link, and a footer redesign, but lacks the upgraded CSS layer. The GitHub copy has the upgraded CSS but the placeholder email.

### What I did about it

- **Base used:** the GitHub copy (upgraded design) **plus** your committed email, Instagram link and footer markup. Result: the best of both, nothing of yours lost.
- **Your glow/shimmer/roaming-fairy CSS** is *not* applied. It was unfinished (invalid placement), and the master prompt says not to change the global theme. It is preserved untouched in `docs/owner-drafts/fairytale-effects-draft.css` so you can finish it separately.
- **Baseline test:** the existing 80-check browser suite (`tests/e2e.py`) passes 80/80 on this base. It is re-run at the end to prove nothing existing broke.

---

## Phase 2 — Design system (what the LMS must inherit)

Everything is defined in `css/styles.css` as CSS custom properties and reusable classes. The LMS reuses these; it adds a small `css/lms.css` that only introduces LMS-specific components (progress bars, lesson list, tables) built from the same tokens.

| Aspect | Existing definition (reused) |
|---|---|
| Palette | sage `#A9AD92`, cream `#FBEAB2`, peach `#FAC68A`, blush `#F2ABAF`, rose `#D5799E`, purple `#9275A5`; text-safe variants `--purple-deep`, `--rose-deep`, `--ink`, `--ink-soft`, `--paper`, `--paper-2` |
| Type | Fraunces (headings), Nunito (body) |
| Shape | `--radius` 20px, `--radius-sm` 12px, soft shadows `--shadow` / `--shadow-lg`, pill buttons |
| Components reused | `.btn` (+`--primary/--ghost/--soft/--sm`), `.card`, `.tag`, `.chip`, `.page-head`, `.crumbs`, `.section`, `.grid--cards`, `.form-card`, `.field` (labels, hints, inline errors), `.status`, `.notice`, `.empty`, `.overlay` + `.modal`, toast, `.reveal` animation, skeleton/empty states |
| Navigation | One header nav + mobile drawer (existing). **No second nav is created.** |
| Responsive | Breakpoints 1020 / 900 / 620 px, drawer menu ≤ 900 px |

---

## Phase 2 — Architecture decisions

### Decision 1 — Frontend stays vanilla JavaScript (React is *not* introduced)
The prompt's "expected" stack lists React, but it also says: *use the existing technology, do not replace it unnecessarily, do not break existing pages, do not add UI libraries, do not create duplicate navigation.* Adding React would force a build step and either a rewrite or a second app living beside the first.
**So the LMS is added as new vanilla-JS page modules (`js/lms/*.js`) that plug into the existing hash router and reuse its components.** The site keeps working when opened by double-click or Live Server. *If you specifically want React, tell me — it is a significant change and I'd suggest doing it as a separate, deliberate migration.*

### Decision 2 — New Node.js + Express + PostgreSQL backend in `server/`
Nothing exists to reuse, so this is new, in the requested stack. Express serves **both** the static site and `/api/*` from one origin. That means:
- cookies work without CORS tricks,
- the site can be deployed as one service,
- no secrets ever reach browser code.

### Decision 3 — Integration points into existing files (kept minimal)
| File | Change |
|---|---|
| `js/app.js` | Expose a small `window.FF` helper object (router `pages`, `esc`, `toast`, `openModal`…); pass URL segments to page functions; add a mount point inside the existing Careers page. |
| `index.html` | Load the LMS scripts and `css/lms.css`; one "Account" entry in the existing header tools/drawer; move the one inline `<script>` into `js/boot.js` so a strict Content-Security-Policy can be enforced. |
| `js/data.js` | Add `apiBase` config and the Careers chatbot FAQ entries. |
| Everything else | Untouched. |

### Decision 4 — Authentication
Passwords hashed with **scrypt** (Node built-in, memory-hard, no native modules to compile on Windows). Server-side **sessions in PostgreSQL** (random token, only its SHA-256 stored), `HttpOnly` + `SameSite=Lax` + `Secure` (in production) cookie, per-session **CSRF token** required on every state-changing request, login/reset **rate limiting**, generic error messages (no account enumeration), password-reset tokens single-use and hashed.

### Decision 5 — Progress is judged by the server
The browser only *reports* playback positions. The server accumulates "watched seconds" limited by real elapsed time between reports, so seeking to the end or sending forged numbers cannot complete a lesson. Reading lessons require a minimum server-measured time. Sequential unlocking, quiz grading, assignment status, coupon pricing and certificate eligibility are all computed in the backend and re-checked on every request.

### Decision 6 — Video
Large files never go in PostgreSQL. Two providers behind one interface:
- **`local`** — admin uploads an MP4 to private disk storage; streamed (HTTP Range) only to enrolled students through an authenticated route. Works today, good for small catalogues and testing.
- **`bunny`** — stores the Bunny Stream video ID; playback uses a server-signed, expiring URL. **Requires your Bunny credentials and has not been tested against a live Bunny account.**
Lessons without a video show a clear placeholder, so the platform is fully usable before any video is uploaded.

### Decision 7 — Payments are honest
No fake payments, no invented gateway details.
- A `PaymentProvider` interface with a Bank Alfalah adapter **skeleton** whose gateway-specific values all come from environment variables and which refuses to run until they are set. Exact request/hash formats must be filled in from Bank Alfalah's official merchant documentation, which you receive with your merchant account.
- Until then paid actions return a clear "payments not configured" error. **Free enrollment via a 100% coupon works fully.** Certificates can be issued after an **admin records a verified offline payment** (bank transfer, etc.) — audited, never automatic.
- When a real provider is wired in, a certificate is issued only after the server re-queries the gateway, confirms status **and** amount, and the payment record transitions exactly once.

### Decision 8 — Certificates
`pdfkit` generates an A4-landscape PDF on demand using Fairy Folio branding and a configurable template (stored in PostgreSQL); a `qrcode` QR links to the public verification page. IDs are random and unguessable. One certificate per enrollment (database unique constraint).

### Dependencies (kept small)
`express`, `pg`, `helmet`, `express-rate-limit`, `cookie-parser`, `zod`, `multer`, `pdfkit`, `qrcode`, `nodemailer`, `dotenv`. Dev/test only: Node's built-in test runner.

---

## Phase delivery map

| Phase | Output |
|---|---|
| 3 | PostgreSQL schema + migrations, Express skeleton, security middleware |
| 4 | Auth, sessions, CSRF, roles, profile, admin bootstrap script |
| 5 | Catalog, learn API, progress engine, quizzes, assignments, secure file/video delivery, student dashboard |
| 6 | Admin API + admin dashboard (course builder, uploads, reviews, students, settings) |
| 7 | Coupons + enrollment |
| 8 | Certificates, PDF, verification |
| 9 | Payment layer, Bank Alfalah preparation, manual verified payments |
| 10 | Legal pages, docs, automated tests on real PostgreSQL, deployment guide |
