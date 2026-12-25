-- Portfolio: books and other illustration projects, with creators, publishers and artwork.
CREATE TABLE IF NOT EXISTS publishers (
  id           bigserial PRIMARY KEY,
  name         text NOT NULL,
  website_url  text,
  logo_path    text,
  description  text,
  verified     boolean NOT NULL DEFAULT false,   -- true only after the owner has confirmed the official site/logo
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT publishers_name_len CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT publishers_url_https CHECK (website_url IS NULL OR website_url ~* '^https?://')
);
CREATE UNIQUE INDEX IF NOT EXISTS publishers_name_key ON publishers (lower(name));

CREATE TABLE IF NOT EXISTS creators (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT creators_name_len CHECK (char_length(name) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX IF NOT EXISTS creators_name_key ON creators (lower(name));

CREATE TABLE IF NOT EXISTS portfolio_projects (
  id            bigserial PRIMARY KEY,
  slug          text NOT NULL UNIQUE,
  category_slug text NOT NULL,                    -- matches window.FF_CATEGORIES slugs (e.g. childrens-book)
  title         text NOT NULL,
  subtitle      text,
  project_type  text NOT NULL,
  description   text NOT NULL,
  publisher_id  bigint REFERENCES publishers(id) ON DELETE SET NULL,
  featured      boolean NOT NULL DEFAULT false,
  sort_order    integer NOT NULL DEFAULT 999,
  is_published  boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pp_slug_fmt CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT pp_title_len CHECK (char_length(title) BETWEEN 1 AND 300)
);
CREATE INDEX IF NOT EXISTS pp_category_idx ON portfolio_projects (category_slug, is_published, featured DESC, sort_order);
CREATE INDEX IF NOT EXISTS pp_publisher_idx ON portfolio_projects (publisher_id);

CREATE TABLE IF NOT EXISTS project_creators (
  project_id  bigint NOT NULL REFERENCES portfolio_projects(id) ON DELETE CASCADE,
  creator_id  bigint NOT NULL REFERENCES creators(id) ON DELETE RESTRICT,
  role        text NOT NULL,
  position    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, creator_id, role),
  CONSTRAINT pc_role CHECK (role IN ('author', 'illustrator'))
);
CREATE INDEX IF NOT EXISTS pc_creator_idx ON project_creators (creator_id);

CREATE TABLE IF NOT EXISTS project_images (
  id          bigserial PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES portfolio_projects(id) ON DELETE CASCADE,
  image_key   text NOT NULL,                      -- cover, title-page, makkah ...
  label       text NOT NULL,
  alt_text    text NOT NULL,
  width       integer NOT NULL CHECK (width > 0),
  height      integer NOT NULL CHECK (height > 0),
  src         text NOT NULL,                      -- default display file (relative to site root)
  srcset      text NOT NULL,                      -- "path 640w, path 1280w, ..."
  sort_order  integer NOT NULL DEFAULT 0,
  UNIQUE (project_id, image_key),
  CONSTRAINT pi_src_safe CHECK (src ~ '^assets/img/portfolio/[a-z0-9._/-]+$' AND src NOT LIKE '%..%')
);
CREATE INDEX IF NOT EXISTS pi_project_idx ON project_images (project_id, sort_order);
