# Adding a book to the portfolio

The portfolio has one source of truth per book: a JSON file in `content/portfolio/books/`.
Everything else (optimised images, the site data file, the database rows) is generated from it.

1. Put the original artwork in `assets-src/portfolio/<slug>/` (originals are never modified or published).
2. Copy `content/portfolio/books/places-allah-loves.json` to `<slug>.json` and edit it:
   title, subtitle, author, illustrators, publisher (`null` if unknown), category, description, and one entry per image
   (`id`, `source` file, `label`, `alt`; optional `crop` as fractions `[x0,y0,x1,y1]`).
   Only write credits that appear in the book. Use `null` for anything unknown and note it in `docs/PORTFOLIO_REVIEW_LIST.md`.
3. Build the website files (needs Python 3 + Pillow: `pip install pillow`):

       python tools/build_portfolio.py

   This writes WebP files to `assets/img/portfolio/<slug>/` and regenerates `js/portfolio-data.js`.
4. Reload the site (VS Code Live Server). The book appears on the home page (if `featured`), in its category hub and on its own page.
   A category that has real work hides its sample entries automatically.
5. Optional — store the same data in PostgreSQL and serve it from the API:

       cd server
       npm run import:portfolio      # runs migrations, then imports; safe to repeat

   Read it back at `GET /api/portfolio/projects` and `GET /api/portfolio/projects/<slug>`.

Notes: the website pages currently read `js/portfolio-data.js` so they also work when opened without the backend.
The database copy is the system of record for the API; both come from the same JSON, so they cannot drift apart.
