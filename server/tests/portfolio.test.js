'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const svc = require('../src/services/portfolio');

const GEN = path.join(__dirname, '..', '..', 'content', 'portfolio', 'build', 'projects.generated.json');
const ROOT = path.join(__dirname, '..', '..');
let client; let books;
before(async () => {
  await h.start();
  await h.db.query('TRUNCATE portfolio_projects, creators, publishers CASCADE');
  books = JSON.parse(fs.readFileSync(GEN, 'utf8'));
  client = new h.Client();
});
after(h.stop);

test('import is idempotent and stores the book with real credits', async () => {
  assert.equal(await svc.importBooks(books), books.length);
  assert.equal(await svc.importBooks(books), books.length); // second run updates in place
  const counts = (await h.db.query(`SELECT (SELECT count(*) FROM portfolio_projects) p, (SELECT count(*) FROM creators) c,
    (SELECT count(*) FROM project_images) i, (SELECT count(*) FROM publishers) pub`)).rows[0];
  assert.equal(counts.p, books.length);
  assert.equal(counts.c, 12);              // 9 authors + 3 illustrators (Rida and Sidra shared across books), no duplicates after the re-run
  assert.equal(counts.pub, 1);             // only the publisher printed on a supplied book; none is invented
});

test('public API returns the book with author, illustrators and ordered images', async () => {
  const r = await client.get('/api/portfolio/projects?category=childrens-book');
  assert.equal(r.status, 200);
  const p = r.data.projects.find((x) => x.slug === 'places-allah-loves');
  assert.ok(p, 'book present');
  assert.equal(p.title, 'Places Allah Loves');
  assert.deepEqual(p.authors, ['Reema Zaman']);
  assert.deepEqual(p.illustrators, ['Maria Saeed', 'Rida Saqib', 'Sidra Saqib']);
  assert.equal(p.publisher, null);
  assert.equal(p.images.length, 9);
  assert.equal(p.images[0].key, 'cover');
  assert.ok(p.images.every((i) => i.alt.length > 20 && i.width > 0 && i.height > 0));
  const one = await client.get('/api/portfolio/projects/places-allah-loves');
  assert.equal(one.status, 200);
  assert.equal(one.data.project.id, p.id);
});

test('I Am Loved! carries the credits, publisher, website (unverified) and ISBN printed on the book', async () => {
  const r = await client.get('/api/portfolio/projects/i-am-loved');
  assert.equal(r.status, 200);
  const p = r.data.project;
  assert.deepEqual(p.authors, ['Sara Annuri']);
  assert.deepEqual(p.illustrators, ['Sidra Saqib', 'Rida Saqib']);
  assert.equal(p.publisher.name, 'Flowers of Jannah Publications');
  assert.equal(p.publisher.websiteUrl, 'https://www.flowersofjannah.com');
  assert.equal(p.publisher.verified, false);
  assert.equal(p.isbn, '978-627-7685-84-3');
  assert.equal(p.images.length, 13);
});

test('What A Waste, Hasan! credits come from the cover', async () => {
  const p = (await client.get('/api/portfolio/projects/what-a-waste-hasan')).data.project;
  assert.equal(p.images.length, 16);
  assert.deepEqual(p.authors, ['Anisa Saba Abbasi']);
  assert.deepEqual(p.illustrators, ['Maria Saeed', 'Rida Saqib']);
  assert.equal(p.publisher.name, 'Flowers of Jannah Publications');
  assert.equal(p.isbn, '978-627-7685-80-5');
});

test('My Beautiful Family credits come from the labelled cover', async () => {
  const p = (await client.get('/api/portfolio/projects/my-beautiful-family')).data.project;
  assert.equal(p.images.length, 18);
  assert.deepEqual(p.authors, ['Amna Umar']);
  assert.deepEqual(p.illustrators, ['Maria Saeed', 'Rida Saqib']);
  assert.equal(p.isbn, null);
});

test('Burger Ki Gadbad credits come from the labelled cover', async () => {
  const p = (await client.get('/api/portfolio/projects/burger-ki-gadbad')).data.project;
  assert.equal(p.images.length, 15);
  assert.deepEqual(p.authors, ['Maheen Ali']);
  assert.deepEqual(p.illustrators, ['Maria Saeed', 'Rida Saqib']);
  assert.equal(p.publisher.name, 'Flowers of Jannah Publications');
  assert.equal(p.isbn, null);
});

test('Ek Thi Maano has no invented credits', async () => {
  const p = (await client.get('/api/portfolio/projects/ek-thi-maano')).data.project;
  assert.equal(p.images.length, 5);
  assert.deepEqual(p.authors, []); assert.deepEqual(p.illustrators, []);
  assert.equal(p.publisher, null); assert.equal(p.isbn, null);
});

test('character-design work imports as 7 projects with no invented credits and ordered images', async () => {
  const r = await client.get('/api/portfolio/projects?category=character-design');
  assert.equal(r.status, 200);
  assert.equal(r.data.projects.length, 7);
  assert.ok(r.data.projects.every((x) => x.authors.length === 0 && x.illustrators.length === 0 && x.publisher === null));
  const props = r.data.projects.find((x) => x.slug === 'props-and-locations');
  assert.equal(props.images.length, 10);
  assert.equal(props.images[0].key, 'treasure-chest');
  assert.equal(props.type, 'Props & locations');
});

test('every image path in the database exists on disk (no broken references)', async () => {
  const rows = (await h.db.query('SELECT src, srcset FROM project_images')).rows;
  assert.ok(rows.length > 0);
  for (const r of rows) {
    const files = [r.src, ...r.srcset.split(',').map((s) => s.trim().split(' ')[0])];
    for (const f of files) assert.ok(fs.existsSync(path.join(ROOT, f)), 'missing ' + f);
  }
});

test('API rejects bad slugs, unknown projects and unpublished rows', async () => {
  assert.equal((await client.get('/api/portfolio/projects/NOT_A_SLUG')).status, 404);
  assert.equal((await client.get('/api/portfolio/projects/does-not-exist')).status, 404);
  assert.equal((await client.get('/api/portfolio/projects?category=%27%3BDROP')).status, 200); // invalid filter ignored, not executed
  await h.db.query("UPDATE portfolio_projects SET is_published=false WHERE slug='places-allah-loves'");
  assert.equal((await client.get('/api/portfolio/projects/places-allah-loves')).status, 404);
  await h.db.query("UPDATE portfolio_projects SET is_published=true WHERE slug='places-allah-loves'");
});

test('database constraints block unsafe image paths and bad roles', async () => {
  await assert.rejects(h.db.query(`INSERT INTO project_images (project_id,image_key,label,alt_text,width,height,src,srcset)
    SELECT id,'x','x','x',1,1,'../../etc/passwd','x' FROM portfolio_projects LIMIT 1`));
  await assert.rejects(h.db.query(`INSERT INTO project_creators (project_id,creator_id,role)
    SELECT p.id,c.id,'publisher' FROM portfolio_projects p, creators c LIMIT 1`));
});

test('Tickle Time, In the Tent, Where is My Sock and the Urdu book: images, ISBNs, featured flags', async () => {
  const exp = { 'tickle-time': ['978-627-7685-89-8', 10], 'in-the-tent': ['978-627-7685-90-4', 10], 'wheres-my-sock': ['978-627-7685-94-2', 10], 'kachhua-aur-khargosh': ['978-627-7685-99-7', 10] };
  for (const [slug, [isbn, n]] of Object.entries(exp)) {
    const p = await svc.get(slug);
    assert.equal(p.isbn, isbn); assert.equal(p.images.length, n);
  }
  assert.equal((await svc.get('cover-kachhua-aur-khargosh')).images.length, 2);
  assert.equal((await svc.get('cover-tickle-time')).images.length, 4);
  assert.equal((await svc.get('kachhua-aur-khargosh')).featured, false);
  assert.equal((await svc.get('tickle-time')).featured, true);
});

test('Lulu! and At the Market: books + 4-image cover cards, ISBNs from barcodes', async () => {
  const lulu = await svc.get('lulu'), market = await svc.get('at-the-market');
  assert.equal(lulu.images.length, 10); assert.equal(market.images.length, 10);
  assert.equal(lulu.isbn, '978-627-7685-93-5'); assert.equal(market.isbn, '978-627-7685-92-8');
  assert.equal((await svc.get('cover-lulu')).images.length, 4);
  assert.equal((await svc.get('cover-at-the-market')).images.length, 4);
});

test('book cover cards: 15 in the book-cover category, front/back images, credits only as printed', async () => {
  const list = await svc.list({ category: 'book-cover' });
  assert.equal(list.length, 15);
  const burger = await svc.get('cover-burger-ki-gadbad');
  assert.equal(burger.images.length, 3);
  const maano = await svc.get('cover-ek-thi-maano');
  assert.equal(maano.images.length, 1);
  assert.equal(maano.isbn, null);
  const dua = await svc.get('cover-arey-arey-dua-toh-parh-lo');
  assert.equal(dua.isbn, '978-627-7685-86-7');
  const names = await svc.get('cover-allah-taala-ke-pyare-naam');
  assert.equal(names.isbn, '978-627-7685-56-0');
});

test('Allah Ta’ala Ke Pyare Naam interior book: 14 images, credits and ISBN as printed on the cover', async () => {
  const p = await svc.get('allah-taala-ke-pyare-naam');
  assert.equal(p.images.length, 14);
  assert.equal(p.isbn, '978-627-7685-56-0');
  assert.equal(p.category, 'childrens-book');
});

test('Under the Umbrella + Kis Ne Sikhaya?: ISBN from barcode, cover card 4 images, Urdu book unfeatured with no invented credits', async () => {
  const u = await svc.get('under-the-umbrella');
  assert.equal(u.images.length, 10); assert.equal(u.isbn, '978-627-7685-91-1'); assert.equal(u.featured, true);
  assert.equal((await svc.get('cover-under-the-umbrella')).images.length, 4);
  const k = await svc.get('kis-ne-sikhaya');
  assert.equal(k.images.length, 9); assert.equal(k.featured, false); assert.equal(k.isbn, null);
  assert.equal(k.authors.length, 0); assert.equal(k.publisher, null);
});
