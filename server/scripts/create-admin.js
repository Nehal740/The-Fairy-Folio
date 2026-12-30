'use strict';
/** Creates (or promotes) the administrator account from ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME. Run: npm run create-admin */
const config = require('../src/config');
const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { hashPassword, passwordProblem } = require('../src/lib/password');

(async () => {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  const name = String(process.env.ADMIN_NAME || 'Fairy Folio Admin').trim();
  if (!email || !password) { console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (in server/.env or the shell) first.'); process.exit(1); }
  const problem = passwordProblem(password, email);
  if (problem) { console.error(problem); process.exit(1); }
  await migrate();
  const hash = await hashPassword(password);
  await db.withTx(async (c) => {
    const { rows } = await c.query('SELECT id FROM users WHERE email=$1', [email]);
    if (rows[0]) {
      await c.query('UPDATE users SET role_id=2, password_hash=$2, is_active=true, failed_login_count=0, locked_until=NULL, email_verified_at=COALESCE(email_verified_at, now()), welcome_sent_at=COALESCE(welcome_sent_at, now()) WHERE id=$1', [rows[0].id, hash]);
      console.log(`Existing account ${email} is now an administrator and its password was updated.`);
    } else {
      const r = await c.query('INSERT INTO users (email, password_hash, role_id, email_verified_at, welcome_sent_at) VALUES ($1,$2,2, now(), now()) RETURNING id', [email, hash]);
      await c.query('INSERT INTO user_profiles (user_id, full_name) VALUES ($1,$2)', [r.rows[0].id, name]);
      console.log(`Administrator ${email} created.`);
    }
  });
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
