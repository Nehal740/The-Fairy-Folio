'use strict';
/** npm run import:portfolio — loads content/portfolio/build/projects.generated.json into PostgreSQL (safe to re-run). */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { migrate } = require('../src/migrate');
const db = require('../src/db');
const svc = require('../src/services/portfolio');

(async () => {
  const file = path.join(__dirname, '..', '..', 'content', 'portfolio', 'build', 'projects.generated.json');
  if (!fs.existsSync(file)) throw new Error('Run "python tools/build_portfolio.py" first: ' + file + ' is missing.');
  await migrate();
  const n = await svc.importBooks(JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log(`Imported ${n} portfolio project(s).`);
  try {
    const a = await require('../src/services/announcements').announceNewProjects();
    if (a.announced) console.log(`Announcement email: ${a.announced} new project(s), ${a.sent}/${a.recipients} sent.`);
    else if (a.skipped === 'SMTP not configured') console.log(`${a.pending} new project(s) will be announced by email once SMTP is configured.`);
  } catch (e) { console.error('Announcement step failed (import itself succeeded):', e.message); }
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
