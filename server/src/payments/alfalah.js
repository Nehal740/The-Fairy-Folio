'use strict';
/**
 * Bank Alfalah (Alfa Payment Gateway) adapter — INTENTIONALLY NOT ACTIVE.
 *
 * Fairy Folio does not yet have a Bank Alfalah merchant account, credentials, sandbox access or the
 * official integration guide, so this file contains NO invented endpoints, field names or hashing
 * rules. It defines the contract the rest of the application already depends on, and stays disabled
 * (ready() === false) until two things are true:
 *   1. every ALFALAH_* environment variable listed in .env.example is set, and
 *   2. the three methods below are implemented from Bank Alfalah's official documentation and
 *      tested in THEIR sandbox, and IMPLEMENTED is changed to true.
 *
 * What the rest of the app guarantees once this is wired in (see services/payments.js):
 *   - the browser/callback is NEVER trusted: after any callback or return, verify() asks the gateway
 *     server-to-server for the real status and amount;
 *   - a payment moves to "succeeded" exactly once (row lock + unique indexes), duplicates are ignored;
 *   - a certificate is issued only after that verified success, never because someone opened a URL.
 */
const config = require('../config');
const { AppError } = require('../errors');

const IMPLEMENTED = false;

const ENV_NAMES = {
  baseUrl: 'ALFALAH_BASE_URL', merchantId: 'ALFALAH_MERCHANT_ID', storeId: 'ALFALAH_STORE_ID', channelId: 'ALFALAH_CHANNEL_ID',
  merchantUsername: 'ALFALAH_MERCHANT_USERNAME', merchantPassword: 'ALFALAH_MERCHANT_PASSWORD', key1: 'ALFALAH_KEY1', key2: 'ALFALAH_KEY2',
};

function missingConfig() {
  return Object.entries(ENV_NAMES).filter(([k]) => !config.payments.alfalah[k]).map(([, env]) => env);
}

const notReady = () => new AppError(501, 'GATEWAY_NOT_IMPLEMENTED',
  'The Bank Alfalah adapter has not been completed. See docs/PAYMENTS_BANK_ALFALAH.md.');

module.exports = {
  name: 'alfalah',
  missingConfig,
  ready: () => IMPLEMENTED && missingConfig().length === 0,

  /**
   * Start a payment.  Input: { payment, user, returnUrl }.
   * Must return: { checkout: { method: 'redirect', url } | { method: 'post', url, fields }, providerRef? }
   */
  async initiate(/* { payment, user, returnUrl } */) { throw notReady(); },

  /**
   * Read a gateway callback / browser return. It is only a HINT used to find our payment.
   * Must return: { merchantOrderId, eventId? }   (eventId lets duplicate callbacks be ignored)
   */
  parseCallback(/* req */) { throw notReady(); },

  /**
   * Ask the gateway (server-to-server) for the authoritative result of `payment`.
   * Must return: { status: 'succeeded' | 'failed' | 'pending', amountCents, currency, providerRef, raw }
   */
  async verify(/* { payment } */) { throw notReady(); },
};
