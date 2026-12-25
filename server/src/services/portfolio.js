'use strict';
/** Portfolio read + import. The importer is idempotent: running it again updates rows in place. */
const db = require('../db');

const PROJECT_SQL = `
  SELECT p.id, p.slug, p.category_slug AS "category", p.title, p.subtitle, p.project_type AS "type", p.description, p.isbn,
         p.featured, p.sort_order AS "sortOrder",
         CASE WHEN pub.id IS NULL THEN NULL ELSE json_build_object('name', pub.name, 'websiteUrl', pub.website_url,
              'logoPath', pub.logo_path, 'verified', pub.verified) END AS publisher,
         COALESCE((SELECT json_agg(c.name ORDER BY pc.position) FROM project_creators pc JOIN creators c ON c.id = pc.creator_id
                   WHERE pc.project_id = p.id AND pc.role = 'author'), '[]'::json) AS authors,
         COALESCE((SELECT json_agg(c.name ORDER BY pc.position) FROM project_creators pc JOIN creators c ON c.id = pc.creator_id
                   WHERE pc.project_id = p.id AND pc.role = 'illustrator'), '[]'::json) AS illustrators,
         COALESCE((SELECT json_agg(json_build_object('key', i.image_key, 'label', i.label, 'alt', i.alt_text, 'width', i.width,
                   'height', i.height, 'src', i.src, 'srcset', i.srcset) ORDER BY i.sort_order)
                   FROM project_images i WHERE i.project_id = p.id), '[]'::json) AS images
  FROM portfolio_projects p LEFT JOIN publishers pub ON pub.id = p.publisher_id
  WHERE p.is_published`;

async function list({ category } = {}) {
  const params = []; let where = '';
  if (category) { params.push(category); where = ' AND p.category_slug = $1'; }
  return (await db.query(`${PROJECT_SQL}${where} ORDER BY p.featured DESC, p.sort_order, p.title`, params)).rows;
}
async function get(slug) {
  return (await db.query(`${PROJECT_SQL} AND p.slug = $1`, [slug])).rows[0] || null;
}

async function upsertCreator(client, name) {
  return (await client.query(`INSERT INTO creators (name) VALUES ($1)
    ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [name])).rows[0].id;
}

/** books: the array (books and other projects) in content/portfolio/build/projects.generated.json */
async function importBooks(books) {
  return db.withTx(async (client) => {
    let n = 0;
    for (const b of books) {
      const m = b._manifest;
      if (!m || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.slug)) throw new Error('Invalid manifest entry: ' + JSON.stringify(m && m.slug));
      let publisherId = null;
      if (m.publisher) {
        // The website is the one printed in the book; `verified` stays false until the owner confirms it.
        publisherId = (await client.query(`INSERT INTO publishers (name, website_url) VALUES ($1,$2)
          ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name, website_url = COALESCE(EXCLUDED.website_url, publishers.website_url)
          RETURNING id`, [m.publisher, m.publisherUrl || null])).rows[0].id;
      }
      const pid = (await client.query(`INSERT INTO portfolio_projects
          (slug, category_slug, title, subtitle, project_type, description, publisher_id, featured, sort_order, isbn)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (slug) DO UPDATE SET category_slug=EXCLUDED.category_slug, title=EXCLUDED.title, subtitle=EXCLUDED.subtitle,
          project_type=EXCLUDED.project_type, description=EXCLUDED.description, publisher_id=EXCLUDED.publisher_id,
          featured=EXCLUDED.featured, sort_order=EXCLUDED.sort_order, isbn=EXCLUDED.isbn, updated_at=now()
        RETURNING id`, [m.slug, m.category, m.title, m.subtitle || null, m.projectType, m.description, publisherId,
        m.featured, m.sortOrder, m.isbn || null])).rows[0].id;

      await client.query('DELETE FROM project_creators WHERE project_id = $1', [pid]);
      const authors = m.author ? [m.author] : [];
      for (const [role, names] of [['author', authors], ['illustrator', m.illustrators || []]]) {
        for (let i = 0; i < names.length; i++) {
          const cid = await upsertCreator(client, names[i]);
          await client.query('INSERT INTO project_creators (project_id, creator_id, role, position) VALUES ($1,$2,$3,$4)', [pid, cid, role, i]);
        }
      }
      await client.query('DELETE FROM project_images WHERE project_id = $1', [pid]);
      for (let i = 0; i < b.images.length; i++) {
        const key = b.images[i].split('/').pop().replace(/-\d+\.webp$/, '');
        await client.query(`INSERT INTO project_images (project_id, image_key, label, alt_text, width, height, src, srcset, sort_order)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [pid, key, b.labels[i], b.alts[i], b.dims[i][0], b.dims[i][1], b.images[i], b.srcsets[i], i]);
      }
      n++;
    }
    return n;
  });
}

module.exports = { list, get, importBooks };
