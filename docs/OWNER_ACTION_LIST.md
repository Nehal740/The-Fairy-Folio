# What YOU still need to do (nothing here can be done by the code alone)

| # | Item | Why / where |
|---|---|---|
| 1 | **Upload your own videos** | Admin → Courses → lesson → Video. Until then lessons show "Video coming soon" and cannot be completed. Only use videos you own or are licensed to use. |
| 2 | **Replace the SAMPLE course** | Delete "Illustration Foundations (SAMPLE COURSE)" and build your real curriculum, descriptions, thumbnails, prices. |
| 3 | **Bank Alfalah / Alfa Payment Gateway** | Merchant account, official docs and sandbox credentials, implement the adapter, test. See `PAYMENTS_BANK_ALFALAH.md`. Until then use free/100% coupons and admin-verified offline payment for certificates. |
| 4 | **Currency decision** | Certificate fee is USD 20 (admin-editable in Admin → Settings). Confirm your bank settles USD. |
| 5 | **Email (SMTP)** | Fill `SMTP_*` in `server/.env`, otherwise password-reset and notification emails are only queued in the database. |
| 6 | **Bunny Stream (optional)** | Create a library, set `BUNNY_*`, and add player-event tracking if you want tracked progress on hosted video. |
| 7 | **Certificate design** | Admin → Certificates → template: heading, signatory name/title, colours. Provide a signature image (manual change) and, for non-Latin names (e.g. Urdu), set `CERTIFICATE_FONT_PATH` to a licensed .ttf. |
| 8 | **Legal pages** | Privacy, Terms, Refund, Course, Certificate policies are **drafts** with [bracketed] gaps. Have them reviewed (ideally by a lawyer) before launch. |
| 9 | **Admin account** | `npm run create-admin` with your real email and a strong unique password. |
| 10 | **Hosting, domain, HTTPS, backups** | `DEPLOYMENT.md`. Test a backup restore. |
| 11 | **Real-world test** | Run through registration → enrol → lessons → quiz → assignment → certificate yourself on the live site before announcing. |
| 12 | **Your earlier requests still open** | The Team Management & Learning Portal (from its SRS) and the Instagram profile set-up advice have not been delivered yet. |

## Email (v2.8)
- Create the Gmail App Password for thefairyfolio@gmail.com and add it to `.env` (docs/EMAIL_SETUP.md). Until then no real email is sent.
- Decide whether the signup "email me about new books" box stays pre-ticked, and update the privacy policy wording.
- Production: https `PUBLIC_BASE_URL`, and consider a transactional email provider with SPF/DKIM for volume.
