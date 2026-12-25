'use strict';
const slugify = (text) =>
  String(text || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';

/** Returns a slug that is not yet used in `table.column`. `table` is a trusted constant. */
async function uniqueSlug(client, table, base, excludeId = null) {
  const root = slugify(base);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const { rowCount } = await client.query(
      `SELECT 1 FROM ${table} WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)`, [candidate, excludeId]);
    if (!rowCount) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

module.exports = { slugify, uniqueSlug };
