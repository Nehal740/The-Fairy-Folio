# Payments & Bank Alfalah (Alfa Payment Gateway) — status and what you must do

## Honest status
* **Bank Alfalah is NOT integrated.** `server/src/payments/alfalah.js` is an inert skeleton: `IMPLEMENTED=false`, `ready()` is always false, and `initiate/parseCallback/verify` throw `501 GATEWAY_NOT_IMPLEMENTED`. No endpoints, field names, hashing rules or credentials were invented.
* Everything *around* the gateway is built and tested using a **simulated** adapter that exists only under `NODE_ENV=test`:
  payment records & states (`created → pending → succeeded | failed | cancelled → refund_pending → refunded`), unique merchant order IDs, row-locked idempotent confirmation, amount/currency checks against our own record, duplicate-callback protection (`payment_events`), failure handling, refund status tracking, and "return/success URL grants nothing".
* With no gateway configured the platform still works: free courses and **100% coupons** enrol students; paid enrolment returns an honest "payment not available"; certificate requests are created and an **admin records a verified offline payment** (bank transfer etc.), which issues the certificate. A visit to any success URL never issues anything.

## The contract an adapter must satisfy (`server/src/payments/index.js`)
```
name: 'alfalah'
ready(): boolean                          // config complete
initiate({payment,user,returnUrl}) -> { checkout:{method:'redirect'|'post', url, fields?}, providerRef? }
parseCallback(req) -> { merchantOrderId, eventId? }       // untrusted hint only
verify({payment}) -> { status:'succeeded'|'pending'|'failed', amountCents, currency, providerRef, raw }
                                           // MUST ask the gateway server-to-server; never trust browser/callback fields
```
Set `PAYMENT_PROVIDER=alfalah` only after the adapter is implemented and `ready()` is true.

## What you (the owner) must do
1. Open a merchant account with Bank Alfalah and request the **Alfa Payment Gateway integration documentation + sandbox credentials**.
2. Check what currencies your merchant account settles in. **The certificate is priced in USD (20.00); many Pakistani merchant accounts settle in PKR** — decide currency/conversion with the bank.
3. Have a developer implement `alfalah.js` from the *official* documentation (redirect/hash/verification/refund specifics), fill the `ALFALAH_*` variables in `server/.env` (see `.env.example`), and test in the bank's sandbox. Only then flip `PAYMENT_PROVIDER`.
4. Register the callback URL `https://YOUR-DOMAIN/api/payments/callback/alfalah` and return URL `https://YOUR-DOMAIN/api/payments/return` with the bank (if required).
5. Run a real low-value transaction and confirm the verification path before announcing online payments.
6. Never put gateway secrets in front-end files or commit `.env`.

Environment variables: `PAYMENT_PROVIDER`, `ALFALAH_MERCHANT_ID`, `ALFALAH_STORE_ID`, `ALFALAH_HASH_KEY`, `ALFALAH_API_BASE`, `ALFALAH_RETURN_URL` (documented, all blank by default).
