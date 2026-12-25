# Learning platform — test report

Run on 2026-12-23 in the build environment (Node 22, PostgreSQL 16, Chromium via Playwright).

| Suite | Command | Result |
|---|---|---|
| Backend integration (real PostgreSQL, real Express app, 39 tests) | `cd server && npm test` | **39 / 39 pass** |
| Browser UI against the running server | `python3 tests/lms_ui.py` | **39 / 39 pass** |
| Original website regression | `python3 tests/e2e.py` | **80 / 80 pass** (unchanged site still works; also from `file://`) |
| Dependency audit | `cd server && npm audit` | 0 vulnerabilities |
| Syntax check of every JS file | `node --check` | clean |

## Your 17 workflows → where they are tested
1 registration · 2 login/logout/lockout/reset · 3 enrolment · 4 coupons (percent, fixed, 100%, limits, expiry, scope, concurrency) · 5 free access via 100% coupon · 6 lesson progression & locking · 7 video progress persistence/resume/anti-skip · 8 assignments (upload validation, review loop, grading, feedback) · 9 quizzes (auto-score, attempts, pass mark, answers hidden) · 10 course completion · 11 certificate eligibility · 12 payment (simulated gateway: verify, duplicates, mismatch, failure, return-URL-grants-nothing) · 13 verification · 14 PDF generation · 15 public verify page · 16 admin course management & delete safeguards · 17 student access restrictions (no enrolment, other students' data, admin endpoints, CSRF, cross-origin).
Files: `server/tests/auth.test.js`, `lms.test.js`, `payments.test.js`, `coupons-security.test.js`, `tests/lms_ui.py`.

## What these tests do NOT prove (read this)
* **Bank Alfalah is not implemented.** Payment logic is tested with a *simulated* gateway that exists only in test mode. Real card payments are untested because no credentials or official documentation were available.
* **Bunny Stream signed playback is untested** against a live account (and tracked progress for externally hosted video is not wired).
* Local video was tested with a tiny fake MP4 (upload, Range streaming, access control); real large files / slow networks were not load-tested.
* Emails are queued in the database; no SMTP server was used.
* No load/performance, penetration or accessibility-audit testing. UI was checked in Chromium only (desktop and a 390px phone).
* Certificate names with non-Latin scripts need a licensed font (`CERTIFICATE_FONT_PATH`); Latin names were checked visually.
* Legal pages are drafts.

**Status: ready for owner review and staging. Do not call it production-ready until the owner actions in `OWNER_ACTION_LIST.md` are done and a staging run-through with real content passes.**
