# Deployment guide

## Requirements
Node.js 20+ (built on 22), PostgreSQL 14+ (built on 16), a server or PaaS that can run a Node process, HTTPS in front (Nginx/Caddy/host TLS), persistent disk for `server/storage` (or object storage — see below).

## Local development (VS Code)
```bash
cd server
cp .env.example .env              # edit DATABASE_URL etc.
npm install
npm run migrate                   # creates all tables (also runs automatically in dev)
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-unique-password' ADMIN_NAME='Your Name' npm run create-admin
npm run seed:demo                 # optional: clearly-labelled SAMPLE course, no videos
npm run dev                       # http://localhost:3000  (site + API from one server)
```
Open **http://localhost:3000** (not Live Server / not a double-clicked file): the site still opens statically, but sign-in, courses and certificates need the server.
Create a dev database once: `createdb ff_lms` and a role (`CREATE ROLE ff_app LOGIN PASSWORD '…'`) matching `DATABASE_URL`.

## Production checklist
1. `NODE_ENV=production`, `PUBLIC_BASE_URL=https://your-domain`, `DATABASE_URL` for a dedicated least-privilege database user, `AUTO_MIGRATE=false` (run `npm run migrate` as a deploy step). Sessions are stored in PostgreSQL (random tokens, only their SHA-256 is stored) so no session secret is needed. In production the server refuses to start without an `https://` `PUBLIC_BASE_URL` or with secure cookies disabled.
2. Run behind HTTPS and set `TRUST_PROXY=1` (so rate limits see real client IPs); cookies are `Secure` in production.
3. `npm ci --omit=dev && npm run migrate && npm start`. Keep it alive with systemd/PM2/the PaaS.
4. Create the admin once (`npm run create-admin`), then **remove `ADMIN_PASSWORD` from the environment**.
5. Configure SMTP (otherwise emails sit in `email_outbox`), Bunny (optional), payments (see PAYMENTS_BANK_ALFALAH.md).
6. Review and finalise legal pages (they are drafts).
7. **Backups**: `npm run backup` prints the exact commands: `pg_dump` the database *and* archive `server/storage`. Schedule them (cron), copy off-server, and test a restore.
8. Logs are JSON lines on stdout (secrets/passwords redacted); ship them to your host's log service.
9. Static files and `/api` are served by the same Node process. For high traffic put a CDN/Nginx cache in front of `/css /js /assets`.

## Videos at scale
Local video upload (admin → lesson → Video) is fine for a small number of short lessons. For real use host videos at Bunny Stream (or similar): set `BUNNY_*`, paste each video's GUID in the lesson. Videos are **never** stored in PostgreSQL. **Known limitation:** progress tracking for externally hosted video needs the host's player events wired in (not done — local-hosted video is tracked).

## Security notes
No client-side secrets; scrypt password hashing; DB-backed sessions; CSRF token + Origin check; rate limits on auth/enrol/quiz/upload/verify; magic-byte upload validation, random filenames, files outside the web root, `nosniff` + attachment downloads; helmet CSP (`script-src 'self'`); parameterised SQL everywhere; static serving whitelisted to `css js assets`. Screen recording cannot be technically prevented — the platform discourages (no download button, no right-click menu, terms) but cannot stop it.
