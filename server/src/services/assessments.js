'use strict';
/** Quizzes and assignments from the student's side, plus assignment review from the admin's side. */
const { notFound, forbidden, conflict, badRequest } = require('../errors');
const { getEnrollment, courseState, refreshCompletion } = require('./progress');
const { notify } = require('../lib/notify');

/* ------------------------------- quizzes ------------------------------- */

async function quizRow(q, quizId) {
  const { rows } = await q.query(
    `SELECT qz.*, c.slug AS course_slug, c.title AS course_title
       FROM quizzes qz JOIN courses c ON c.id = qz.course_id WHERE qz.id=$1`, [quizId]);
  if (!rows[0]) throw notFound('Quiz not found');
  return rows[0];
}

function findQuizItem(state, quizId) {
  if (state.finalAssessment && state.finalAssessment.id === quizId) return state.finalAssessment;
  for (const m of state.modules) { const z = m.quizzes.find((x) => x.id === quizId); if (z) return z; }
  return null;
}

/** Questions WITHOUT answers (is_correct is never sent to the browser). */
async function getQuizForStudent(q, user, quizId) {
  const qz = await quizRow(q, quizId);
  const enrollment = await getEnrollment(q, user.id, qz.course_id);
  const { state } = await courseState(q, enrollment);
  const item = findQuizItem(state, quizId);
  if (!item) throw notFound('Quiz not found');
  if (item.locked) throw forbidden('Finish the required lessons first to unlock this assessment.', 'QUIZ_LOCKED');
  const { rows: questions } = await q.query(
    'SELECT id, prompt, kind, points FROM quiz_questions WHERE quiz_id=$1 ORDER BY position, id', [quizId]);
  const { rows: options } = questions.length
    ? await q.query('SELECT id, question_id, text FROM quiz_options WHERE question_id = ANY($1) ORDER BY position, id', [questions.map((x) => x.id)])
    : { rows: [] };
  const { rows: last } = await q.query(
    'SELECT attempt_no, percent, passed, submitted_at FROM quiz_attempts WHERE quiz_id=$1 AND enrollment_id=$2 ORDER BY attempt_no DESC LIMIT 5', [quizId, enrollment.id]);
  return {
    quiz: item,
    course: { id: qz.course_id, slug: qz.course_slug, title: qz.course_title },
    questions: questions.map((x) => ({ ...x, options: options.filter((o) => o.question_id === x.id).map((o) => ({ id: o.id, text: o.text })) })),
    previousAttempts: last.map((a) => ({ attemptNo: a.attempt_no, percent: Number(a.percent), passed: a.passed, submittedAt: a.submitted_at })),
  };
}

/** Grades on the server. Runs inside a transaction; the enrolment row lock serialises attempts. */
async function submitQuizAttempt(client, user, quizId, answers) {
  const qz = await quizRow(client, quizId);
  const enrollment = await getEnrollment(client, user.id, qz.course_id, { lock: true });
  const { state } = await courseState(client, enrollment);
  const item = findQuizItem(state, quizId);
  if (!item) throw notFound('Quiz not found');
  if (item.locked) throw forbidden('Finish the required lessons first to unlock this assessment.', 'QUIZ_LOCKED');
  if (item.passed) throw conflict('You have already passed this assessment.', 'ALREADY_PASSED');
  if (item.maxAttempts && item.attempts >= item.maxAttempts) throw forbidden('You have used all attempts for this assessment.', 'ATTEMPTS_EXHAUSTED');

  const { rows: questions } = await client.query('SELECT * FROM quiz_questions WHERE quiz_id=$1 ORDER BY position, id', [quizId]);
  const { rows: options } = await client.query(
    'SELECT * FROM quiz_options WHERE question_id = ANY($1)', [questions.map((x) => x.id)]);
  const qById = new Map(questions.map((x) => [x.id, x]));
  const oById = new Map(options.map((o) => [o.id, o]));

  for (const [qid, oid] of Object.entries(answers)) {
    const opt = oById.get(oid);
    if (!qById.has(qid) || !opt || opt.question_id !== qid) throw badRequest('One of your answers is not valid for this assessment.', undefined, 'INVALID_ANSWER');
  }

  let score = 0;
  let max = 0;
  const results = questions.map((qu) => {
    max += qu.points;
    const chosen = oById.get(answers[qu.id]);
    const isCorrect = !!(chosen && chosen.is_correct);
    if (isCorrect) score += qu.points;
    return { questionId: qu.id, answered: !!chosen, isCorrect, explanation: qu.explanation, correctOptionId: null };
  });
  const percent = max ? Math.round((score / max) * 10000) / 100 : 0;
  const passed = percent >= qz.pass_percent;
  if (passed) { // only reveal the key once the student has passed
    for (const r of results) r.correctOptionId = (options.find((o) => o.question_id === r.questionId && o.is_correct) || {}).id || null;
  }

  const attemptNo = item.attempts + 1;
  const { rows } = await client.query(
    `INSERT INTO quiz_attempts (quiz_id, enrollment_id, user_id, attempt_no, answers, score_points, max_points, percent, passed)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) RETURNING id, submitted_at`,
    [quizId, enrollment.id, user.id, attemptNo, JSON.stringify(answers), score, max, percent, passed]);

  await notify(client, user.id, 'quiz_result', `${qz.title}: ${passed ? 'passed' : 'not passed yet'}`,
    `You scored ${percent}% (pass mark ${qz.pass_percent}%).`, `#/learn/${qz.course_slug}`);

  let completion = null;
  if (passed) completion = await refreshCompletion(client, enrollment.id);
  const attemptsRemaining = qz.max_attempts ? Math.max(0, qz.max_attempts - attemptNo) : null;
  return {
    attempt: { id: rows[0].id, attemptNo, scorePoints: score, maxPoints: max, percent, passed, passPercent: qz.pass_percent },
    results, attemptsRemaining,
    courseCompleted: !!(completion && completion.newlyCompleted),
  };
}

/* ------------------------------ assignments ------------------------------ */

async function assignmentRow(q, id) {
  const { rows } = await q.query(
    `SELECT a.*, m.course_id, c.slug AS course_slug, c.title AS course_title
       FROM assignments a JOIN modules m ON m.id = a.module_id JOIN courses c ON c.id = m.course_id WHERE a.id=$1`, [id]);
  if (!rows[0]) throw notFound('Assignment not found');
  return rows[0];
}

function findAssignmentItem(state, id) {
  for (const m of state.modules) { const a = m.assignments.find((x) => x.id === id); if (a) return a; }
  return null;
}

async function getAssignmentForStudent(q, user, id) {
  const a = await assignmentRow(q, id);
  const enrollment = await getEnrollment(q, user.id, a.course_id);
  const { state } = await courseState(q, enrollment);
  const item = findAssignmentItem(state, id);
  if (!item) throw notFound('Assignment not found');
  if (item.locked) throw forbidden('Finish the required lessons first to unlock this assignment.', 'ASSIGNMENT_LOCKED');
  const { rows: subs } = await q.query(
    `SELECT id, attempt_no, original_name, size_bytes, note, is_late, status, grade, feedback, reviewed_at, submitted_at
       FROM assignment_submissions WHERE assignment_id=$1 AND enrollment_id=$2 ORDER BY attempt_no DESC`, [id, enrollment.id]);
  return {
    assignment: { id: a.id, title: a.title, instructions: a.instructions, dueAt: a.due_at, allowLate: a.allow_late, maxPoints: a.max_points, passPoints: a.pass_points, mandatory: a.is_mandatory },
    course: { id: a.course_id, slug: a.course_slug, title: a.course_title },
    status: item.status,
    submissions: subs.map((s) => ({
      id: s.id, attemptNo: s.attempt_no, fileName: s.original_name, sizeBytes: s.size_bytes, note: s.note, isLate: s.is_late,
      status: s.status, grade: s.grade, feedback: s.feedback, reviewedAt: s.reviewed_at, submittedAt: s.submitted_at,
    })),
    canSubmit: item.status === 'not_submitted' || item.status === 'needs_revision',
  };
}

/** `stored` = { fileName, originalName, mime, sizeBytes } of an already validated upload. */
async function submitAssignment(client, user, id, stored, note) {
  const a = await assignmentRow(client, id);
  const enrollment = await getEnrollment(client, user.id, a.course_id, { lock: true });
  const { state } = await courseState(client, enrollment);
  const item = findAssignmentItem(state, id);
  if (!item) throw notFound('Assignment not found');
  if (item.locked) throw forbidden('Finish the required lessons first to unlock this assignment.', 'ASSIGNMENT_LOCKED');
  if (item.status === 'submitted') throw conflict('Your submission is waiting for review.', 'AWAITING_REVIEW');
  if (item.status === 'approved') throw conflict('This assignment has already been approved.', 'ALREADY_APPROVED');
  const { rows: t } = await client.query('SELECT now() AS now');
  const late = !!a.due_at && t[0].now > a.due_at;
  if (late && !a.allow_late) throw conflict('The deadline for this assignment has passed.', 'DEADLINE_PASSED');
  const { rows: n } = await client.query(
    'SELECT COALESCE(max(attempt_no),0)+1 AS next FROM assignment_submissions WHERE assignment_id=$1 AND enrollment_id=$2', [id, enrollment.id]);
  const { rows } = await client.query(
    `INSERT INTO assignment_submissions (assignment_id, enrollment_id, user_id, attempt_no, file_name, original_name, mime, size_bytes, note, is_late)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, attempt_no, submitted_at, is_late`,
    [id, enrollment.id, user.id, n[0].next, stored.fileName, stored.originalName, stored.mime, stored.sizeBytes, note || '', late]);
  return { id: rows[0].id, attemptNo: rows[0].attempt_no, submittedAt: rows[0].submitted_at, isLate: rows[0].is_late };
}

/** Admin review. Approved requires a grade at or above the pass mark. */
async function reviewSubmission(client, adminId, submissionId, { status, grade, feedback }) {
  const { rows } = await client.query(
    `SELECT s.*, a.max_points, a.pass_points, a.title AS assignment_title, c.slug AS course_slug
       FROM assignment_submissions s JOIN assignments a ON a.id = s.assignment_id
       JOIN modules m ON m.id = a.module_id JOIN courses c ON c.id = m.course_id
      WHERE s.id=$1 FOR UPDATE OF s`, [submissionId]);
  const s = rows[0];
  if (!s) throw notFound('Submission not found');
  if (grade != null && grade > s.max_points) throw badRequest(`Grade cannot exceed ${s.max_points}.`, { grade: `Maximum is ${s.max_points}` }, 'VALIDATION');
  if (status === 'approved' && (grade == null || grade < s.pass_points)) {
    throw badRequest(`Approval needs a grade of at least ${s.pass_points}.`, { grade: `At least ${s.pass_points} to approve` }, 'VALIDATION');
  }
  await client.query(
    `UPDATE assignment_submissions SET status=$2, grade=$3, feedback=$4, reviewed_by=$5, reviewed_at=now() WHERE id=$1`,
    [submissionId, status, grade == null ? null : grade, feedback || '', adminId]);
  await notify(client, s.user_id, 'assignment_feedback',
    `Feedback on ${s.assignment_title}`,
    status === 'approved' ? `Your assignment was approved${grade != null ? ` (${grade}/${s.max_points})` : ''}.` : 'Your assignment needs changes. Please read the feedback and resubmit.',
    `#/learn/${s.course_slug}`, { email: true });
  let completion = null;
  if (status === 'approved') completion = await refreshCompletion(client, s.enrollment_id);
  return { courseCompleted: !!(completion && completion.newlyCompleted) };
}

module.exports = { getQuizForStudent, submitQuizAttempt, getAssignmentForStudent, submitAssignment, reviewSubmission, findQuizItem, findAssignmentItem };
