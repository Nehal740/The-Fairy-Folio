'use strict';
/**
 * Coupon & price logic. The browser NEVER supplies a price: it sends a course id and a code,
 * and everything below is computed from the database on the server.
 */
const db = require('../db');
const { unprocessable } = require('../errors');

const normaliseCode = (code) => String(code || '').trim().toUpperCase();
const invalid = (code, message) => unprocessable(message, code);

/**
 * Validate a coupon for (user, course). Throws a 422 AppError with a specific code if unusable.
 * With { lock: true } the coupon row is locked until the surrounding transaction ends, which
 * serialises concurrent redemptions so usage limits cannot be exceeded.
 */
async function evaluateCoupon(client, { code, userId, courseId, lock = false }) {
  const c = normaliseCode(code);
  const { rows } = await client.query(`SELECT * FROM coupons WHERE code = $1 ${lock ? 'FOR UPDATE' : ''}`, [c]);
  const coupon = rows[0];
  if (!coupon || !coupon.is_active) throw invalid('COUPON_INVALID', 'This coupon code is not valid.');

  const { rows: t } = await client.query('SELECT now() AS now');
  const now = t[0].now;
  if (coupon.starts_at && now < coupon.starts_at) throw invalid('COUPON_NOT_STARTED', 'This coupon is not active yet.');
  if (coupon.expires_at && now >= coupon.expires_at) throw invalid('COUPON_EXPIRED', 'This coupon has expired.');

  const { rows: scope } = await client.query('SELECT course_id FROM coupon_courses WHERE coupon_id=$1', [coupon.id]);
  if (scope.length && !scope.some((r) => r.course_id === courseId)) throw invalid('COUPON_NOT_APPLICABLE', 'This coupon does not apply to this course.');

  const { rows: counts } = await client.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE user_id = $2)::int AS mine FROM coupon_redemptions WHERE coupon_id = $1`,
    [coupon.id, userId]);
  if (coupon.max_redemptions && counts[0].total >= coupon.max_redemptions) throw invalid('COUPON_EXHAUSTED', 'This coupon has reached its usage limit.');
  if (counts[0].mine >= coupon.per_user_limit) throw invalid('COUPON_USER_LIMIT', 'You have already used this coupon.');
  return coupon;
}

function priceWithCoupon(basePriceCents, coupon) {
  let discount = 0;
  if (coupon) {
    discount = coupon.discount_type === 'percent'
      ? Math.round((basePriceCents * coupon.discount_value) / 100)
      : coupon.discount_value;
    discount = Math.min(basePriceCents, Math.max(0, discount));
  }
  return { basePriceCents, discountCents: discount, finalPriceCents: basePriceCents - discount };
}

/** Full server-side quote for a course (and optional coupon code). */
async function quote(client, { course, userId, couponCode, lock = false }) {
  let coupon = null;
  if (couponCode && String(couponCode).trim()) {
    coupon = await evaluateCoupon(client, { code: couponCode, userId, courseId: course.id, lock });
  }
  const price = priceWithCoupon(course.price_cents, coupon);
  return {
    ...price,
    currency: course.currency,
    coupon: coupon ? { id: coupon.id, code: coupon.code, type: coupon.discount_type, value: coupon.discount_value } : null,
  };
}

module.exports = { normaliseCode, evaluateCoupon, priceWithCoupon, quote };
