'use strict';
const db = require('../db');
const { notFound, conflict, forbidden, unavailable } = require('../errors');
const { quote } = require('./coupons');
const { notify } = require('../lib/notify');
const payments = require('../payments');

async function loadCourse(client, courseId) {
  const { rows } = await client.query('SELECT * FROM courses WHERE id=$1 AND is_published AND archived_at IS NULL', [courseId]);
  if (!rows[0]) throw notFound('Course not found');
  return rows[0];
}

/** Read-only price preview for the checkout screen. Authoritative price is recomputed when enrolling. */
async function quoteForUser(user, courseId, couponCode) {
  const course = await loadCourse(db, courseId);
  const q = await quote(db, { course, userId: user.id, couponCode });
  return { courseId: course.id, title: course.title, ...q };
}

async function existingEnrollment(client, userId, courseId) {
  const { rows } = await client.query('SELECT * FROM enrollments WHERE user_id=$1 AND course_id=$2', [userId, courseId]);
  return rows[0] || null;
}

/** Create the enrolment (+ coupon redemption) for a final price of zero. Runs inside a transaction. */
async function createEnrollment(client, { user, course, source, pricePaidCents = 0, coupon = null, discountCents = 0 }) {
  const { rows } = await client.query(
    `INSERT INTO enrollments (user_id, course_id, source, price_paid_cents, coupon_id)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`, [user.id, course.id, source, pricePaidCents, coupon ? coupon.id : null]);
  const enrollment = rows[0];
  if (coupon) {
    await client.query(
      'INSERT INTO coupon_redemptions (coupon_id, user_id, course_id, enrollment_id, discount_cents) VALUES ($1,$2,$3,$4,$5)',
      [coupon.id, user.id, course.id, enrollment.id, discountCents]);
  }
  await notify(client, user.id, 'enrollment', `You are enrolled in ${course.title}`,
    'Your course is ready. Start with the first lesson whenever you like.', `#/learn/${course.slug}`, { email: true });
  return enrollment;
}

/**
 * Enrol the signed-in user. The price is ALWAYS recomputed here from the database.
 *   final price 0  -> enrolled immediately (free course or 100% coupon)
 *   final price >0 -> needs an online payment; refuses honestly if no gateway is configured
 */
async function enroll(user, courseId, couponCode) {
  return db.withTx(async (client) => {
    const course = await loadCourse(client, courseId);
    const prior = await existingEnrollment(client, user.id, course.id);
    if (prior) {
      if (['active', 'completed'].includes(prior.status)) throw conflict('You are already enrolled in this course.', 'ALREADY_ENROLLED', { enrollmentId: prior.id });
      throw forbidden('Your enrolment for this course is not active. Please contact us.', 'ENROLLMENT_INACTIVE');
    }
    const q = await quote(client, { course, userId: user.id, couponCode, lock: true });
    if (q.finalPriceCents === 0) {
      const coupon = q.coupon ? { id: q.coupon.id } : null;
      const enrollment = await createEnrollment(client, {
        user, course, source: coupon ? 'coupon' : 'free', pricePaidCents: 0, coupon, discountCents: q.discountCents,
      });
      return { status: 'enrolled', enrollment: { id: enrollment.id, courseId: course.id, courseSlug: course.slug }, pricing: q };
    }
    const provider = payments.getOnlineProvider();
    if (!provider) {
      throw unavailable('Online payment is not available yet. If you have a valid promotional coupon, enter it to enrol for free.', 'PAYMENTS_UNAVAILABLE');
    }
    return { status: 'payment_required', pricing: q, course: { id: course.id, slug: course.slug }, provider: provider.name };
  }).then(async (result) => {
    if (result.status !== 'payment_required') return result;
    // Online payment: start it outside the enrolment transaction (it may call the gateway).
    const { startCoursePayment } = require('./payments');
    const started = await startCoursePayment(user, result.course.id, result.pricing);
    return { status: 'payment_required', pricing: result.pricing, payment: started.payment, checkout: started.checkout };
  }).catch((err) => {
    if (err && err.code === '23505') throw conflict('You are already enrolled in this course.', 'ALREADY_ENROLLED');
    throw err;
  });
}

module.exports = { quoteForUser, enroll, createEnrollment, loadCourse };
