# Running The Fairy Folio with Docker (local)

One command starts the website, the LMS and its PostgreSQL database.

## First time
1. Install and open **Docker Desktop** (wait until it says "Engine running").
2. Stop any other copy of the site that uses port 3000 (for example `npm run dev`).
3. In the project folder (where `docker-compose.yml` is), run in PowerShell:
   ```
   copy .env.docker.example .env
   notepad .env
   ```
   Fill in `DB_PASSWORD` (letters and digits only), `ADMIN_EMAIL` and `ADMIN_PASSWORD` (10+ characters, must not contain your email). Save and close.
4. Start everything:
   ```
   docker compose up --build
   ```
   The first build takes a few minutes. When you see "The Fairy Folio is running", open http://localhost:3000.
5. Log in to the LMS with the admin email and password from `.env`.

## Every day after that
Open Docker Desktop. The containers start by themselves (they restart automatically). Or press Play on the project under *Containers*, or run `docker compose up -d`. Then open http://localhost:3000.

## Useful commands
- Stop (data is kept): `docker compose down`
- Logs: `docker compose logs -f web`
- Rebuild after changing website files: `docker compose up --build -d`
- Delete everything including the database: `docker compose down -v` (cannot be undone)

## Notes
- The database is not published to your PC, so it cannot clash with a PostgreSQL installed on Windows. Data lives in Docker volumes `ff_pgdata` and `ff_storage` (uploaded videos/files).
- `.env` holds passwords. It is in `.gitignore`; never commit or share it.
- This setup is for local use (plain http, development mode). Production needs https, a strong database password, real SMTP, and the items in `docs/OWNER_ACTION_LIST.md`.
- Emails are not sent without SMTP; password-reset links are printed in `docker compose logs web`.
