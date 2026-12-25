'use strict';
/**
 * Progress engine — the single source of truth for what a student has finished.
 *
 * The browser only REPORTS playback positions. The server decides, from real elapsed time,
 * how much of a lesson was genuinely covered, which lessons are unlocked, and when a course
 * is complete. Nothing here trusts a "completed" flag from the client.
 */
const db = require('../db');
const { AppError, notFound, forbidden, conflict } = require('../errors');
const { notify } = require('../lib/notify');

const MAX_BEAT_GAP_SECONDS = 45;   // a longer silence is treated as "student was away": no credit for that interval
const MAX_PLAYBACK_SPEED = 2;      // fastest playback rate we credit (players offer up to 2x)
const READING_GAP_CAP_SECONDS = 25;

/* ---------------------------- pure helpers ---------------------------- */

function mergeRanges(ranges) {
  const sorted = ranges.filter((r) => r[1] > r[0]).map((r) => [r[0], r[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 0.001) last[1] = Math.max(last[1], r[1]); else out.push(r);
  }
  return out;
}
const rangesLength = (ranges) => ranges.reduce((sum, r) => sum + (r[1] - r[0]), 0);
const round2 = (n) => Math.round(n * 100) / 100;

const videoNeeded = (lesson) => (lesson.duration_seconds || 0) * lesson.completion_percent / 100;
const hasPlayableContent = (lesson) => lesson.lesson_type === 'reading' || lesson.video_provider !== 'none';

function lessonPercent(lesson, p) {
  if (!p) return 0;
  if (p.completed_at) return 100;
  if (lesson.lesson_type === 'video') {
    const need = videoNeeded(lesson);
    return need > 0 ? Math.min(99, Math.floor((p.covered_seconds / need) * 100)) : 0;
  }
  return Math.min(99, Math.floor((p.watched_seconds / lesson.required_seconds) * 100));
}

/* ---------------------------- data loading ---------------------------- */

/** The full course tree. With studentView, quizzes that have no questions yet are hidden. */
async function loadStructure(q, courseId, { studentView = true } = {}) {
  const { rows: cs } = await q.query('SELECT * FROM courses WHERE id=$1', [courseId]);
  if (!cs[0]) throw notFound('Course not found');
  const course = cs[0];
  const { rows: modules } = await q.query('SELECT * FROM modules WHERE course_id=$1 ORDER BY position, created_at', [courseId]);
  const ids = modules.map((m) => m.id);
  const [lessons, assignments, quizzes] = await Promise.all([
    ids.length ? q.query('SELECT * FROM lessons WHERE module_id = ANY($1) ORDER BY position, created_at', [ids]) : { rows: [] },
    ids.length ? q.query('SELECT * FROM assignments WHERE module_id = ANY($1) ORDER BY position, created_at', [ids]) : { rows: [] },
    q.query(`SELECT qz.*, (SELECT count(*) FROM quiz_questions qq WHERE qq.quiz_id = qz.id)::int AS question_count
               FROM quizzes qz WHERE qz.course_id=$1 ORDER BY position, created_at`, [courseId]),
  ]);
  const usableQuizzes = quizzes.rows.filter((z) => !studentView || z.question_count > 0);
  for (const m of modules) {
    m.lessons = lessons.rows.filter((l) => l.module_id === m.id);
    m.assignments = assignments.rows.filter((a) => a.module_id === m.id);
    m.quizzes = usableQuizzes.filter((z) => z.kind === 'module' && z.module_id === m.id);
  }
  const finalQuiz = usableQuizzes.find((z) => z.kind === 'final') || null;
  return { course, modules, finalQuiz };
}

async function loadFacts(q, enrollmentId) {
  const [lp, quiz, subs] = await Promise.all([
    q.query('SELECT * FROM lesson_progress WHERE enrollment_id=$1', [enrollmentId]),
    q.query(`SELECT quiz_id, count(*)::int AS attempts, max(percent) AS best, bool_or(passed) AS passed
               FROM quiz_attempts WHERE enrollment_id=$1 GROUP BY quiz_id`, [enrollmentId]),
    q.query(`SELECT DISTINCT ON (assignment_id) * FROM assignment_submissions
              WHERE enrollment_id=$1 ORDER BY assignment_id, attempt_no DESC`, [enrollmentId]),
  ]);
  return {
    lessonProgress: new Map(lp.rows.map((r) => [r.lesson_id, r])),
    quizStats: new Map(quiz.rows.map((r) => [r.quiz_id, r])),
    latestSubmission: new Map(subs.rows.map((r) => [r.assignment_id, r])),
  };
}

/* ---------------------------- state machine (pure) ---------------------------- */

function quizItem(z, facts, locked) {
  const s = facts.quizStats.get(z.id);
  const attempts = s ? s.attempts : 0;
  const passed = !!(s && s.passed);
  return {
    id: z.id, title: z.title, description: z.description, kind: z.kind, passPercent: z.pass_percent, maxAttempts: z.max_attempts,
    mandatory: z.kind === 'final' ? true : z.is_mandatory, questionCount: z.question_count,
    attempts, bestPercent: s ? Number(s.best) : null, passed,
    attemptsRemaining: z.max_attempts ? Math.max(0, z.max_attempts - attempts) : null,
    status: passed ? 'passed' : attempts ? 'failed' : 'not_attempted',
    locked,
  };
}

/**
 * Turns the course tree + the student's recorded facts into: what is unlocked, what is done,
 * overall percentage and whether every mandatory activity is complete.
 */
function computeState(structure, facts) {
  const { course, modules, finalQuiz } = structure;
  let earlierRequiredIncomplete = false;
  let gateOpen = true; // with course.gate_modules, the next module waits for this module's assessments
  let total = 0;
  let done = 0;
  let firstOpenLessonId = null;

  const outModules = modules.map((m) => {
    const moduleOpen = gateOpen;
    const priorBlocked = earlierRequiredIncomplete;

    const lessons = m.lessons.map((l) => {
      const p = facts.lessonProgress.get(l.id);
      const completed = !!(p && p.completed_at);
      const locked = !moduleOpen || earlierRequiredIncomplete;
      if (l.is_required) {
        total += 1;
        if (completed) done += 1; else earlierRequiredIncomplete = true;
      }
      const percent = lessonPercent(l, p);
      if (!locked && !completed && firstOpenLessonId === null && hasPlayableContent(l)) firstOpenLessonId = l.id;
      return {
        id: l.id, title: l.title, description: l.description, type: l.lesson_type, required: l.is_required,
        durationSeconds: l.duration_seconds, requiredSeconds: l.lesson_type === 'reading' ? l.required_seconds : null,
        hasVideo: l.video_provider !== 'none', playable: hasPlayableContent(l),
        locked, completed, percent,
        status: completed ? 'completed' : locked ? 'locked' : percent > 0 ? 'in_progress' : 'available',
      };
    });

    const requiredLessonsDone = m.lessons.filter((l) => l.is_required)
      .every((l) => { const p = facts.lessonProgress.get(l.id); return p && p.completed_at; });
    const assessLocked = !moduleOpen || priorBlocked || !requiredLessonsDone;

    let assessmentsDone = true;
    const assignments = m.assignments.map((a) => {
      const latest = facts.latestSubmission.get(a.id);
      const approved = !!latest && latest.status === 'approved';
      if (a.is_mandatory) { total += 1; if (approved) done += 1; else assessmentsDone = false; }
      return {
        id: a.id, title: a.title, mandatory: a.is_mandatory, dueAt: a.due_at, maxPoints: a.max_points, passPoints: a.pass_points,
        locked: assessLocked, status: latest ? latest.status : 'not_submitted', grade: latest ? latest.grade : null, done: approved,
      };
    });
    const quizzes = m.quizzes.map((z) => {
      const item = quizItem(z, facts, assessLocked);
      if (item.mandatory) { total += 1; if (item.passed) done += 1; else assessmentsDone = false; }
      return item;
    });

    if (course.gate_modules) gateOpen = gateOpen && assessmentsDone;
    const lessonDone = lessons.filter((l) => l.required).every((l) => l.completed);
    return {
      id: m.id, title: m.title, description: m.description,
      locked: lessons.length ? lessons.every((l) => l.locked) : (!moduleOpen || priorBlocked),
      lessons, assignments, quizzes, lessonsComplete: lessonDone, assessmentsComplete: assessmentsDone,
      complete: lessonDone && assessmentsDone,
    };
  });

  let final = null;
  if (finalQuiz) {
    const locked = earlierRequiredIncomplete || !gateOpen;
    final = quizItem(finalQuiz, facts, locked);
    total += 1;
    if (final.passed) done += 1;
  }

  return {
    modules: outModules,
    finalAssessment: final,
    totals: { total, done },
    percent: total ? Math.round((done / total) * 100) : 0,
    complete: total > 0 && done === total,
    nextLessonId: firstOpenLessonId,
  };
}

/* ---------------------------- access checks ---------------------------- */

async function getEnrollment(q, userId, courseId, { lock = false } = {}) {
  const { rows } = await q.query(
    `SELECT * FROM enrollments WHERE user_id=$1 AND course_id=$2 ${lock ? 'FOR UPDATE' : ''}`, [userId, courseId]);
  const e = rows[0];
  if (!e) throw forbidden('Please enrol in this course to access it.', 'NOT_ENROLLED');
  if (!['active', 'completed'].includes(e.status)) throw forbidden('Your access to this course is currently not active. Please contact us.', 'ENROLLMENT_INACTIVE');
  return e;
}

async function lessonContext(q, lessonId) {
  const { rows } = await q.query(
    `SELECT l.*, m.course_id, m.title AS module_title FROM lessons l JOIN modules m ON m.id = l.module_id WHERE l.id=$1`, [lessonId]);
  if (!rows[0]) throw notFound('Lesson not found');
  return rows[0];
}

/** Resolves a lesson for a student and verifies enrolment and that the lesson is unlocked. */
async function assertLessonAccess(q, user, lessonId, { lockEnrollment = false } = {}) {
  const lesson = await lessonContext(q, lessonId);
  const enrollment = await getEnrollment(q, user.id, lesson.course_id, { lock: lockEnrollment });
  const structure = await loadStructure(q, lesson.course_id);
  const facts = await loadFacts(q, enrollment.id);
  const state = computeState(structure, facts);
  const item = state.modules.flatMap((m) => m.lessons).find((l) => l.id === lessonId);
  if (!item) throw notFound('Lesson not found');
  if (item.locked) throw forbidden('Complete the previous required lesson to unlock this one.', 'LESSON_LOCKED');
  return { lesson, enrollment, structure, facts, state, item };
}

/* ---------------------------- progress recording ---------------------------- */

async function lockProgressRow(client, enrollmentId, lessonId) {
  await client.query('INSERT INTO lesson_progress (enrollment_id, lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [enrollmentId, lessonId]);
  const { rows } = await client.query(
    `SELECT *, EXTRACT(EPOCH FROM (clock_timestamp() - last_heartbeat_at)) AS gap
       FROM lesson_progress WHERE enrollment_id=$1 AND lesson_id=$2 FOR UPDATE`, [enrollmentId, lessonId]);
  return rows[0];
}

/**
 * A playback "heartbeat". Credit is given only for forward movement that real time could explain,
 * so seeking to the end, looping one scene or sending forged positions cannot finish a lesson.
 */
async function recordHeartbeat(client, { enrollment, lesson, position }) {
  const row = await lockProgressRow(client, enrollment.id, lesson.id);
  if (lesson.lesson_type === 'video' && lesson.video_provider === 'none') {
    throw conflict('This lesson\u2019s video has not been uploaded yet.', 'NO_VIDEO');
  }
  const gap = row.gap === null ? null : Number(row.gap);
  let covered = Array.isArray(row.covered) ? row.covered : [];
  let coveredSeconds = Number(row.covered_seconds);
  let watched = Number(row.watched_seconds);
  let lastPosition = Number(row.last_position);
  let completedAt = row.completed_at;

  if (lesson.lesson_type === 'video') {
    const duration = lesson.duration_seconds || Infinity;
    const pos = Math.max(0, Math.min(Number(position) || 0, duration));
    if (gap !== null && gap <= MAX_BEAT_GAP_SECONDS && pos > lastPosition) {
      const allowed = gap * MAX_PLAYBACK_SPEED + 1;
      if (pos - lastPosition <= allowed) {
        covered = mergeRanges([...covered, [lastPosition, pos]]);
        coveredSeconds = round2(rangesLength(covered));
      }
      // a bigger jump is a seek: no credit for the skipped part
    }
    lastPosition = pos;
    if (!completedAt && lesson.duration_seconds && coveredSeconds >= videoNeeded(lesson)) completedAt = new Date();
  } else {
    if (gap !== null) watched = round2(watched + Math.min(gap, READING_GAP_CAP_SECONDS));
    // reading lessons are completed by an explicit (server-validated) "Mark as complete"
  }

  await client.query(
    `UPDATE lesson_progress
        SET covered=$3::jsonb, covered_seconds=$4, watched_seconds=$5, last_position=$6,
            last_heartbeat_at=clock_timestamp(), completed_at=COALESCE(completed_at, $7)
      WHERE id=$1 AND enrollment_id=$2`,
    [row.id, enrollment.id, JSON.stringify(covered), coveredSeconds, watched, lastPosition, completedAt]);

  const justCompleted = !row.completed_at && !!completedAt;
  return {
    completed: !!completedAt, justCompleted,
    percent: lessonPercent(lesson, { completed_at: completedAt, covered_seconds: coveredSeconds, watched_seconds: watched }),
    resumePosition: lastPosition,
  };
}

/** Explicit completion request. Succeeds only if the server-side criteria are already met. */
async function completeLesson(client, { enrollment, lesson }) {
  const row = await lockProgressRow(client, enrollment.id, lesson.id);
  if (row.completed_at) return { completed: true, justCompleted: false };
  let ok;
  let detail;
  if (lesson.lesson_type === 'video') {
    if (lesson.video_provider === 'none') throw conflict('This lesson\u2019s video has not been uploaded yet.', 'NO_VIDEO');
    ok = !!lesson.duration_seconds && Number(row.covered_seconds) >= videoNeeded(lesson);
    detail = { required: `${lesson.completion_percent}% of the video`, watchedSeconds: Number(row.covered_seconds), neededSeconds: round2(videoNeeded(lesson)) };
  } else {
    ok = Number(row.watched_seconds) >= lesson.required_seconds;
    detail = { requiredSeconds: lesson.required_seconds, spentSeconds: Number(row.watched_seconds) };
  }
  if (!ok) throw conflict('You have not finished this lesson yet.', 'LESSON_NOT_FINISHED', detail);
  await client.query('UPDATE lesson_progress SET completed_at = now() WHERE id=$1', [row.id]);
  return { completed: true, justCompleted: true };
}

/**
 * Recompute completion for an enrolment after anything changed. Marks the enrolment
 * "completed" (once, permanently) when every mandatory activity is done.
 */
async function refreshCompletion(client, enrollmentId) {
  const { rows } = await client.query('SELECT * FROM enrollments WHERE id=$1 FOR UPDATE', [enrollmentId]);
  const enrollment = rows[0];
  if (!enrollment) throw notFound('Enrolment not found');
  const structure = await loadStructure(client, enrollment.course_id);
  const facts = await loadFacts(client, enrollment.id);
  const state = computeState(structure, facts);
  let newlyCompleted = false;
  if (state.complete && enrollment.status === 'active') {
    await client.query("UPDATE enrollments SET status='completed', completed_at=now() WHERE id=$1", [enrollment.id]);
    newlyCompleted = true;
    await notify(client, enrollment.user_id, 'course_completed', `You completed ${structure.course.title}`,
      structure.course.certificate_enabled
        ? 'Congratulations! You can now request your certificate from your dashboard.'
        : 'Congratulations on completing the course!',
      `#/learn/${structure.course.slug}`, { email: true });
  }
  return { state, newlyCompleted, enrollment, structure };
}

async function courseState(q, enrollment) {
  const structure = await loadStructure(q, enrollment.course_id);
  const facts = await loadFacts(q, enrollment.id);
  return { structure, facts, state: computeState(structure, facts) };
}

module.exports = {
  mergeRanges, rangesLength, computeState, loadStructure, loadFacts,
  getEnrollment, lessonContext, assertLessonAccess,
  recordHeartbeat, completeLesson, refreshCompletion, courseState, hasPlayableContent,
};
