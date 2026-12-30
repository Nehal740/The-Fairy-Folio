# The Fairy Folio — Website + Learning Platform

> **v2.0** adds a Career & Internship **Learning Platform** (accounts, courses, lessons, quizzes, assignments, coupons, certificates, admin console) to the existing site **without changing its design**. The original static site still works exactly as before; the learning features need the small Node/PostgreSQL server in `server/`.

## v2.1 — Storybook elements
- `assets-src/elements/` holds the 12 original 3500–5000 px PNG elements (untouched, not served).
- `assets/img/elements/` holds trimmed 256 px and 512 px WebP versions used by the site.
- `js/elements.js` + `css/elements.css` add the decoration layer: elements sit in the side gutters of the home, about, service-hub and shop pages (wide screens only), plus two accents beside the hero logo. They are `aria-hidden`, non-interactive, still when reduced motion is on, and removable by deleting those two files and their tags in `index.html`.

## v2.2 — Real artwork: books in the portfolio
- First book added: **Places Allah Loves** (home page featured card, Children's Book Illustration hub, full book page with credits and gallery).
- Real work replaces samples: a category that has real projects no longer shows its sample entries.
- Adding more books: see `docs/PORTFOLIO_GUIDE.md`. Items still needing your input: `docs/PORTFOLIO_REVIEW_LIST.md`.
- New database tables (`server/migrations/002_portfolio.sql`), `npm run import:portfolio`, and a public read API at `/api/portfolio/projects`.

## Quick start — the learning platform
```bash
cd server && cp .env.example .env && npm install && npm run migrate
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='long-unique-password' npm run create-admin
npm run seed:demo      # optional sample course (no videos)
npm run dev            # open http://localhost:3000
```
Full guide: `docs/DEPLOYMENT.md` · API: `docs/API.md` · roles: `docs/ROLES_AND_PERMISSIONS.md` · payments: `docs/PAYMENTS_BANK_ALFALAH.md` · **what you must still do: `docs/OWNER_ACTION_LIST.md`** · test results: `docs/LMS_TEST_REPORT.md`.
Where things are: `server/` (API + migrations + tests), `js/lms/` (student, admin & public pages), `css/lms.css` (uses the existing design tokens only). The static site (`index.html`) still opens by double-click or Live Server; LMS pages then show a friendly "server isn't running" message.

---

# The Fairy Folio — Illustration Agency Website

**Tagline:** Where Imagination Meets Creativity
**Version:** 1.0 · Frontend-only build (HTML5 · CSS3 · vanilla JavaScript, no build step)

A portfolio-led website for The Fairy Folio, built from the SRS. It includes a home page, six category hubs, project detail pages, global search, bookmarks, a demo shop with cart, About Us, Contact, Careers/Internships and a floating chatbot.

---

## 0. What's new in this version

- **Splash screen** built from your logo (floating logo, sparkles, animated title, loading bar; click *Skip intro* to skip).
- **Animated hamburger** → X, with a slide-in drawer, blurred backdrop, staggered links, Services accordion, body-scroll lock, Esc/backdrop/link to close.
- Scroll progress bar, back-to-top button, shrinking sticky header, services marquee, refined cards, buttons and page transitions.
- Responsive polish for phones (320px+), tablets and large desktops; all animations respect *reduced motion*.

## 1. How to open it in Visual Studio Code

1. Unzip the folder and open it in VS Code (**File → Open Folder…** → `the-fairy-folio`).
2. Easiest: install the **Live Server** extension (Ritwick Dey), right-click `index.html` → **Open with Live Server**.
3. No extension? Just double-click `index.html` — it also works straight from the file system (no server needed, because content lives in `js/data.js`, not in fetched JSON).
4. Optional alternative: `python -m http.server 8080` in the project folder, then visit http://localhost:8080.

> Fonts (Fraunces, Nunito) load from Google Fonts. Offline, the site falls back to Georgia / system fonts and still works.

## 2. Project structure

```
the-fairy-folio/
├── index.html            Page shell: header, footer, search, modal, chatbot
├── css/styles.css        Design system, layout, responsive rules
├── js/
│   ├── data.js           ★ ALL CONTENT & CONFIG (edit this file)
│   ├── art.js            Palette-based placeholder artwork generator
│   └── app.js            Router, pages, search, bookmarks, cart, forms, chatbot
├── assets/img/
│   ├── logo.png          Your logo (transparent, cropped)
│   ├── logo-small.png    Header / footer / chatbot size
│   ├── favicon.png
│   └── portfolio/        ← put real artwork here
└── docs/
    ├── SITE_MAP.md       Navigation diagram
    └── TEST_CASES.md     Test cases & results
├── tests/e2e.py          Automated browser tests (optional, needs Playwright)
```

## 3. ⚠️ What you MUST replace before launch

The SRS requires genuine content only. Nothing here is invented as a real client, award or testimonial — but the portfolio is **sample content** so the layout can be seen:

| Item | Where | What to do |
|---|---|---|
| Project artwork & text | `FF_PROJECTS` in `js/data.js` | Add real images to `assets/img/portfolio/`, list them in `images: ["assets/img/portfolio/x.jpg", …]`, update title/description, set `sample: false` |
| Contact email | `FF_CONFIG.email` | Currently `hello@example.com` — **replace with the real address** |
| Social links | `FF_CONFIG.socials` | Add approved links only; hidden while empty |
| Shop products & prices | `FF_PRODUCTS` | Sample items — replace with real products or remove |
| Testimonials | `FF_TESTIMONIALS` | Empty = section hidden. Add only approved client quotes |
| Team members | About page | Shows roles only; add named profiles once members approve |
| Job openings | Careers page | None listed (general interest route only) |
| Sixth category | `FF_CATEGORIES` | Proposed "Editorial & Commercial Illustration" — confirm or rename (SRS note) |

Add a project: copy an object in `FF_PROJECTS`, give it a unique `id`, and set `cat` to a category `slug`. It appears in its hub, search, bookmarks and related-work automatically.

## 4. Feature checklist (mapped to the SRS)

| SRS | Feature | Notes |
|---|---|---|
| 1.6.1 | Home | Name, tagline, hero with logo, CTAs, six category entries, featured projects, process, team intro |
| 1.6.2 | Category hubs ×6 | Intro, cards (thumbnail, title, description, labels), filter by type, featured filter, sort, enquiry CTA |
| 1.6.3 | Project details | Multi-image gallery + lightbox, brief/approach/deliverables/tools, related work, enquiry action |
| 1.6.4 | Global search | Header button or press `/`; live results, full results page, empty state, Clear button |
| 1.6.5 | Bookmarks | Heart buttons with saved state, Bookmarks page, stored in `localStorage` (browser/device-specific) |
| 1.6.6 | Shop & cart | Product details modal, add/remove, quantities, subtotal/total. **Demo only** |
| 1.6.7 | Chatbot | Floating launcher, quick replies, FAQ matching with page links, fallback reply |
| 1.6.8 | About & process | Purpose, strengths, standards, roles, six-step workflow |
| 1.6.9 | Contact | Validated form, honest success/error states, email fallback |
| 1.6.10 | Careers | Opportunity types, "no openings" notice, general-interest form (no file uploads) |
| 1.6.11 | Navigation | Search, Bookmarks, About, Contact, chatbot on every page; breadcrumbs |
| 1.6.12 | UI | Hover states, subtle transitions, focus rings, responsive cards, footer |

## 5. Honest-behaviour rules built in (SRS 1.5)

- **Forms never fake success.** With no backend, the form says *"Your message has NOT been sent yet"* and offers an email-app link / copy button.
  To make forms real: create a Formspree (or similar) endpoint and paste its URL in `FF_CONFIG.formEndpoint`. The form then shows true success/error states.
- **Checkout is a demo.** The cart totals items; "Checkout (demo)" explains no order or payment occurred.
- **Chatbot** uses a curated FAQ and states it cannot submit enquiries, quote, or book.
- No API keys or credentials exist in the code.

## 6. Accessibility & performance

Skip link · semantic landmarks · keyboard-operable menus, dialogs (Esc closes, focus trapped and restored) · visible focus rings · labelled form fields with inline errors · alt text for all imagery · AA-contrast text colours (darker supporting shades of the palette are used for text) · `prefers-reduced-motion` respected · lazy-loaded images · no frameworks or heavy libraries.

## 7. Browser support

Current Chrome, Edge, Firefox and Safari. (Uses ES2015+, CSS Grid, `IntersectionObserver`.)

## 8. Known limitations

- Frontend-only: no database, accounts, real orders, payments or admin panel.
- Bookmarks/cart are per-browser (`localStorage`); private mode may not persist them.
- Placeholder artwork is generated SVG until real images are supplied.
- The **demonstration video (MP4)** required by the SRS must be screen-recorded by you from the finished site (e.g. OBS, Win+G, or QuickTime) — it can't be generated from code. A suggested shot list is at the end of `docs/TEST_CASES.md`.
- Optional extras requiring owner approval (live AI chatbot, payments, backend/CMS) are intentionally excluded.

## 9. Suggested next steps

Add real portfolio images → set email & socials → connect a form service → deploy (GitHub Pages / Netlify / Vercel: just upload the folder) → record the demo video.

## v2.3 — Character Design cards + swipe gallery
- New manifests folder: `content/portfolio/projects/*.json` (non-book work). Run `python tools/build_portfolio.py` then `npm run import:portfolio`.
- Cut-out artwork is auto-trimmed of empty canvas (originals untouched) and shown whole, never cropped.
- Project galleries now swipe (touch / mouse drag), have arrows, a counter, keyboard arrows and a scrolling thumbnail strip.
- DB import file renamed to `projects.generated.json`.

## v2.4 — two more children's books
- Added `i-am-loved` (with credits, publisher, ISBN printed on the book) and `ek-thi-maano` manifests in `content/portfolio/books/`.
- New migration `003_book_isbn.sql` (ISBN column). `npm run import:portfolio` applies it and imports the books; publisher websites are stored unverified.
- Book cards/detail pages now show only the credits that actually exist.

## v2.5
- Added the children's book **What A Waste, Hasan!** (16 pages).
- I Am Loved ISBN corrected to the barcode value 978-627-7685-84-3 (see docs/PORTFOLIO_REVIEW_LIST.md).
- Added the Arabic reader **My Beautiful Family** (18 pages).
- Added the Urdu picture book **Burger Ki Gadbad** (15 images).

## v2.6
Book Cover Design category now holds 8 real cover cards (front + back each), built from `content/portfolio/books/cover-*.json`. Backend tests 51/51, e2e 108/108, LMS UI 39/39 (Chromium, PostgreSQL 16 sandbox).

## v2.7
Added the interior pages of Allah Ta’ala Ke Pyare Naam to Children’s Books. Backend 52/52, e2e 109/109, LMS UI 39/39.

## Docker
See docs/DOCKER.md: `copy .env.docker.example .env`, edit it, then `docker compose up --build`.

## Email verification & announcements (v2.8)
See docs/EMAIL_SETUP.md. Needs a Gmail App Password for thefairyfolio@gmail.com (not included).

### v2.9
Added *Lulu!* and *At the Market* (children's books + book-cover cards), featured at the top. Manifests may now carry optional `extraCredits: [{label, value}]`. Hub order is featured first, then `sortOrder`.

### v3.0
Added *Tickle Time*, *In the Tent*, *Where's My Sock?* (featured, top) and the Urdu book *Kachhua aur Khargosh* (not featured, bottom), each with a book-cover card. Hub grid is now sorted on first paint.

### v3.1
Added *Under the Umbrella* (featured, book + cover card) and the Urdu picture book *Kis Ne Sikhaya?* (working title, not featured, bottom of Children's Books). Tests: backend 63/63, e2e 118/118, LMS UI 42/42.
