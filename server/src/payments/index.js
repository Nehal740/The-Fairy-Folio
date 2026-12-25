'use strict';
const config = require('../config');

const adapters = { alfalah: require('./alfalah') };

/** The configured online gateway adapter, or null when none is ready. (Manual payments are separate.) */
function getOnlineProvider() {
  const name = config.payments.provider;
  if (!name || name === 'none') return null;
  const adapter = adapters[name];
  return adapter && adapter.ready() ? adapter : null;
}

function getAdapter(name) { return adapters[name] || null; }

/** Test-only: lets automated tests plug in a simulated gateway. Refuses to run outside NODE_ENV=test. */
function registerAdapterForTests(name, adapter) {
  if (!config.isTest) throw new Error('registerAdapterForTests is only available when NODE_ENV=test');
  adapters[name] = adapter;
}

module.exports = { getOnlineProvider, getAdapter, registerAdapterForTests };
