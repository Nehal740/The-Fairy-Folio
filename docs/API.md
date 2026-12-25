# Fairy Folio Learning Platform — API reference

Base: same origin, `/api`. JSON in/out. Errors: `{ "error": { "code", "message", "details?" } }`.
Auth: HTTP-only session cookie. **State-changing requests (non-GET) must send `X-CSRF-Token`** (returned by `/auth/login`, `/auth/register`, `/auth/me`). Cross-site `Origin` headers are refused.
Roles: `student`, `admin`. **S** = signed-in student/admin, **A** = admin only, **P** = public.

## Auth
| Method & path | Who | Notes |
|---|---|---|
| POST `/auth/register` `{fullName,email,password}` | P | password ≥10 chars, not common; 409 if email exists |
| POST `/auth/login` `{email,password}` | P | generic error; 5 failures → 15 min lock |
| POST `/auth/logout` | S | |
| GET `/auth/me` | P | `{user:null}` when signed out |
| POST `/auth/forgot-password` `{email}` | P | always the same response; email is queued (SMTP optional) |
| POST `/auth/reset-password` `{token,password}` | P | single-use, expires, revokes all sessions |
| POST `/auth/change-password` | S | revokes other sessions |

## Student
| GET `/me`, PATCH `/me` | S | profile |
|---|---|---|
| GET `/me/dashboard` | S | only the caller's courses, progress, results, certificates |
| GET `/me/notifications`, POST `/me/notifications/read` | S | |
| GET `/catalog/categories`, `/catalog/courses?category&level&q`, `/catalog/courses/:slug` | P | published only; no quiz answers |
| POST `/enrollments/quote` `{courseId,couponCode?}` | S | display only |
| POST `/enrollments` `{courseId,couponCode?}` | S | price recomputed on the server. Final price 0 → enrolled (201). >0 → needs a payment provider, otherwise **503 PAYMENTS_UNAVAILABLE** |
| GET `/learn/courses/:slug` | S+enrolled | structure, locks, progress |
| GET `/learn/lessons/:id` | S+unlocked | content, playback info, resume position, materials |
| POST `/learn/lessons/:id/heartbeat` `{position}` | S+unlocked | server credits only time that really elapsed |
| POST `/learn/lessons/:id/complete` | S+unlocked | 409 unless the lesson is genuinely finished |
| GET `/learn/lessons/:id/video` | S+unlocked | Range streaming (local provider) |
| GET `/learn/resources/:id` | S+unlocked | attachment download |
| GET `/learn/quizzes/:id`, POST `/learn/quizzes/:id/attempt` `{answers:{qid:optionId}}` | S+unlocked | answers revealed only after passing |
| GET `/learn/assignments/:id`, POST `/learn/assignments/:id/submit` (multipart `file`,`note`) | S+unlocked | |
| GET `/learn/submissions/:id/file` | owner | |
| GET `/certificates/eligibility/:courseId`, POST `/certificates/request` `{courseId}`, POST `/certificates/request/:id/pay`, GET `/certificates/:publicId/pdf` | S (owner) | issued only after verified payment |
| GET `/verify/:publicId` | **P** | name, course, dates, status only |
| GET `/payments/config`, GET `/payments/mine`, ALL `/payments/callback/:provider`, ALL `/payments/return` | mixed | callback/return are *hints*; the server re-verifies with the gateway |

## Admin (`/admin/*`, role admin only; every change that matters is written to `audit_log`)
`overview` · `categories` CRUD · `courses` CRUD + `/:id/archive` + `/:id/thumbnail` · `courses/:id/modules`, `modules/:id` · `modules/:id/lessons`, `lessons/:id` · `lessons/:id/video` (upload), `lessons/:id/video-ref` (Bunny), `lessons/:id/resources`, `resources/:id` · `modules/:id/assignments`, `assignments/:id` · `submissions`, `submissions/:id/file`, `submissions/:id/review` · `courses/:id/quizzes`, `quizzes/:id`, `quizzes/:id/questions` (PUT replace) · `coupons` CRUD · `students`, `students/:id`, `enrollments` (POST manual enrol, PATCH status) · `payments`, `payments/:id/refund-status` · `certificate-requests`, `…/:id/record-payment`, `…/:id/reject` · `certificates`, `certificates/:publicId/revoke` · `certificate-template` (GET/PUT) · `settings` (GET/PUT certificate price) · `audit`.

Delete safeguards (409): courses with enrolments/certificates (archive instead), modules/lessons/assignments/quizzes with student data, used coupons (deactivate instead), quiz questions after attempts.
