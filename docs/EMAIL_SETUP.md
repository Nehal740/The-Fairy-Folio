# Email setup (thefairyfolio@gmail.com)

## What the website now does
| When | Email |
|---|---|
| Someone creates an account | A 6-digit verification code. The account can only sign in after the code is entered. |
| Right after verification | One welcome email from The Fairy Folio, and the dashboard opens. |
| New portfolio project imported (`npm run import:portfolio`, also on every Docker start) | One "new work" email to subscribers. Projects older than 7 days are never announced. |
| You want to announce anything else | Admin API `POST /api/admin/announcements` (see below). |

Rules built in: codes are stored only as a hash, expire after 15 minutes, allow 5 wrong tries, and a new code can be requested once a minute. Every announcement carries an Unsubscribe link and the `List-Unsubscribe` header. People who unsubscribe (or untick the box when signing up) still get verification and password-reset emails, nothing else. Emails are sent one by one at a gentle pace (about 1 every 1.5 s, at most 450 per announcement) because Gmail allows roughly 500 emails a day on a normal account.

## Connect Gmail (you must do this part, the website cannot do it for you)
1. Sign in to the Google Account of thefairyfolio@gmail.com.
2. Security -> turn on **2-Step Verification**.
3. Security -> **App passwords** -> create one called "Fairy Folio website". Google shows 16 letters. Copy them **without spaces**.
4. Put these in `.env` (Docker) or `server/.env` (plain Node):
```
MAIL_FROM=The Fairy Folio <thefairyfolio@gmail.com>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=thefairyfolio@gmail.com
SMTP_PASS=<the 16 letters>
```
5. Restart: `docker compose up -d` (Docker) or restart `npm run dev`.
6. Create a test account with another email address and check that the code arrives (also look in Spam the first time).

Never share the app password, never commit `.env`. If it leaks, delete it in your Google Account and create a new one.

## Without SMTP (local testing)
Nothing is sent and nothing is faked: messages are saved in the `email_outbox` table and printed in the server console, so you can read the verification code there (Docker: `docker compose logs web`). Announcements cannot be sent and the admin endpoint says so.

## Send your own announcement (admin)
Log in as admin, then from the browser console or any API tool (a dry run only counts recipients):
```
POST /api/admin/announcements
{ "subject": "New book is here", "headline": "Meet our newest picture book",
  "body": "Short text. A blank line starts a new paragraph.",
  "linkPath": "/#/category/childrens-book", "imageUrl": "/assets/img/portfolio/burger-ki-gadbad/cover-1280.webp", "dryRun": true }
```
Remove `dryRun` to send for real. `GET /api/admin/announcements` lists what was sent and how many subscribers there are.

## Before going live
- Set `PUBLIC_BASE_URL` to your real **https** address. Links in emails point there, and the logo and artwork only appear in emails when it is https (a localhost address cannot be reached by someone's inbox).
- For many subscribers or better delivery use a sending domain with SPF/DKIM/DMARC (a transactional provider) instead of a personal Gmail account.
- Add a postal/contact line and have the privacy policy mention email updates (see `docs/OWNER_ACTION_LIST.md`).
