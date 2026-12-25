-- 003: ISBN printed on a book's back cover (optional) and the publisher website printed in the book.
ALTER TABLE portfolio_projects ADD COLUMN IF NOT EXISTS isbn text;
ALTER TABLE portfolio_projects DROP CONSTRAINT IF EXISTS portfolio_projects_isbn_fmt;
ALTER TABLE portfolio_projects ADD CONSTRAINT portfolio_projects_isbn_fmt CHECK (isbn IS NULL OR isbn ~ '^[0-9X-]{10,17}$');
