-- Email verification codes, welcome/announcement emails, opt-out. Existing accounts are treated as verified.
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN marketing_opt_in boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN unsubscribe_token text;
ALTER TABLE users ADD COLUMN welcome_sent_at timestamptz;
UPDATE users SET email_verified_at = created_at, welcome_sent_at = created_at WHERE email_verified_at IS NULL;
UPDATE users SET unsubscribe_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') WHERE unsubscribe_token IS NULL;
ALTER TABLE users ALTER COLUMN unsubscribe_token SET DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
ALTER TABLE users ALTER COLUMN unsubscribe_token SET NOT NULL;
CREATE UNIQUE INDEX users_unsubscribe_token_uq ON users (unsubscribe_token);

-- Only a hash of the 6-digit code is stored. Limited attempts, short expiry.
CREATE TABLE email_verifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  attempts   smallint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_verifications_user_idx ON email_verifications (user_id, created_at DESC);

ALTER TABLE email_outbox ADD COLUMN body_html text;
ALTER TABLE email_outbox ADD COLUMN kind text NOT NULL DEFAULT 'transactional';
ALTER TABLE email_outbox ADD COLUMN attempts smallint NOT NULL DEFAULT 0;

-- Admin-written announcements (and the log of what was sent).
CREATE TABLE announcements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject     text NOT NULL,
  headline    text NOT NULL,
  body        text NOT NULL,
  link_path   text,
  image_url   text,
  source      text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin','portfolio')),
  recipients  integer NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Projects already in the database are marked as announced so only genuinely new ones trigger an email.
ALTER TABLE portfolio_projects ADD COLUMN announced_at timestamptz;
UPDATE portfolio_projects SET announced_at = now();
