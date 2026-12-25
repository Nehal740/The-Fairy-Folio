'use strict';
/**
 * Creates ONE clearly-labelled SAMPLE course so you can see the platform working.
 * It contains NO videos (video lessons show a "coming soon" placeholder until you upload your own).
 * Delete it from Admin → Courses when you no longer need it. Run: npm run seed:demo
 */
const db = require('../src/db');
const { migrate } = require('../src/migrate');

(async () => {
  await migrate();
  const { rows: ex } = await db.query("SELECT id FROM courses WHERE slug='sample-illustration-foundations'");
  if (ex[0]) { console.log('Sample course already exists.'); return db.close(); }
  await db.withTx(async (c) => {
    const { rows: cat } = await c.query('SELECT id FROM course_categories ORDER BY position LIMIT 1');
    const { rows: [course] } = await c.query(
      `INSERT INTO courses (slug, title, short_description, description, learning_objectives, level, estimated_minutes, category_id, price_cents, currency, certificate_enabled, certificate_info, is_published)
       VALUES ('sample-illustration-foundations','Illustration Foundations (SAMPLE COURSE)','A sample course that shows how lessons, quizzes and assignments work. Replace it with your real curriculum.',
       $1,$2::jsonb,'beginner',90,$3,4900,'USD',true,'Sample certificate for demonstration.',true) RETURNING id`,
      ['SAMPLE CONTENT for demonstration only. Edit or delete this course from the admin console.\n\nIt has two modules, a quiz, an assignment and a final assessment. Video lessons are placeholders until you upload your own videos.',
        JSON.stringify(['Understand how the learning platform works', 'Practise a quiz and an assignment']), cat[0] && cat[0].id]);
    const mod = async (title, pos) => (await c.query('INSERT INTO modules (course_id,title,description,position) VALUES ($1,$2,$3,$4) RETURNING id', [course.id, title, 'Sample module', pos])).rows[0].id;
    const m1 = await mod('Getting started', 1); const m2 = await mod('Practice', 2);
    await c.query(`INSERT INTO lessons (module_id,title,description,lesson_type,position,duration_seconds,is_required) VALUES ($1,'Welcome (video placeholder, optional)','Your own video goes here. Optional here so the sample can be completed without videos.','video',1,300,false)`, [m1]);
    await c.query(`INSERT INTO lessons (module_id,title,description,content,lesson_type,position,required_seconds) VALUES ($1,'How this course works','Reading lesson','Lessons unlock in order.\n\nVideo lessons are completed by watching them. Reading lessons need a little time on the page.\n\nQuizzes are auto-marked; assignments are reviewed by the team.','reading',2,15)`, [m1]);
    await c.query(`INSERT INTO lessons (module_id,title,description,content,lesson_type,position,required_seconds) VALUES ($1,'Sketching basics','Reading lesson','Warm up with simple shapes. Circles, boxes and cylinders are the building blocks of most characters.','reading',1,15)`, [m2]);
    const q = async (mid, kind, title, pass, pos) => (await c.query('INSERT INTO quizzes (course_id,module_id,kind,title,pass_percent,position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [course.id, mid, kind, title, pass, pos])).rows[0].id;
    const quiz1 = await q(m1, 'module', 'Module 1 quiz', 70, 1); const fin = await q(null, 'final', 'Final assessment', 60, 2);
    const qs = async (quiz, prompt, kind, opts) => { const r = (await c.query('INSERT INTO quiz_questions (quiz_id,prompt,kind,position) VALUES ($1,$2,$3,0) RETURNING id', [quiz, prompt, kind])).rows[0].id; let i = 0; for (const [t, ok] of opts) await c.query('INSERT INTO quiz_options (question_id,text,is_correct,position) VALUES ($1,$2,$3,$4)', [r, t, ok, i++]); };
    await qs(quiz1, 'Lessons unlock in order.', 'true_false', [['True', true], ['False', false]]);
    await qs(quiz1, 'Who reviews assignments?', 'mcp'.replace('mcp', 'mcq'), [['The Fairy Folio team', true], ['Nobody', false], ['A robot only', false]]);
    await qs(fin, 'A certificate is issued only after verified payment.', 'true_false', [['True', true], ['False', false]]);
    await c.query(`INSERT INTO assignments (module_id,title,instructions,max_points,pass_points,position) VALUES ($1,'Sketch assignment','Upload a photo or scan of a simple character sketch.',100,50,1)`, [m2]);
  });
  console.log('Sample course created (published, no videos). Sign in as admin to edit or delete it.');
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
