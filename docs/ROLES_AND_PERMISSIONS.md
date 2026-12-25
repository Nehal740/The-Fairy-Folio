# Roles & permissions
| Capability | Anonymous | Student | Admin |
|---|---|---|---|
| Browse catalogue, course pages, verify certificates, legal pages | ✅ | ✅ | ✅ |
| Register / sign in / reset password | ✅ | – | – |
| Enrol (free or valid coupon), learn, take quizzes, submit assignments | – | ✅ own enrolments only | ✅ |
| Dashboard, notifications, certificate request/download | – | ✅ own data only | ✅ |
| Any `/api/admin/*` | ❌ 401 | ❌ 403 | ✅ |
| Change payment status, issue certificates, change completion, change price | ❌ | ❌ (server decides; no endpoint accepts these from students) | ✅ via audited admin endpoints |
Enforcement is on the server (middleware `requireAuth` / `requireAdmin`, enrolment checks in `assertLessonAccess`, ownership checks in every student query). The browser UI merely hides things.
