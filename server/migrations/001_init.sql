-- =====================================================================
-- The Fairy Folio LMS — initial schema (PostgreSQL 13+)
-- Every table has a primary key, timestamps and the constraints needed
-- to keep data consistent even if application code has a bug.
-- =====================================================================

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- ---------- roles & users ----------
CREATE TABLE roles (
  id   smallint PRIMARY KEY,
  name text NOT NULL UNIQUE
);
INSERT INTO roles (id, name) VALUES (1, 'student'), (2, 'admin');

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL CHECK (email = lower(email) AND position('@' in email) > 1),
  password_hash      text NOT NULL,
  role_id            smallint NOT NULL REFERENCES roles(id) DEFAULT 1,
  is_active          boolean NOT NULL DEFAULT true,
  failed_login_count integer NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (email);
CREATE TRIGGER users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_profiles (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name  text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
  phone      text,
  country    text,
  bio        text CHECK (bio IS NULL OR length(bio) <= 1000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER user_profiles_updated BEFORE UPDATE ON user_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Server-side sessions: only a SHA-256 of the cookie token is stored.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  csrf_token   text NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

-- ---------- course catalogue ----------
CREATE TABLE course_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  slug       text NOT NULL UNIQUE,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE courses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id         uuid REFERENCES course_categories(id) ON DELETE SET NULL,
  slug                text NOT NULL UNIQUE,
  title               text NOT NULL CHECK (length(btrim(title)) >= 3),
  short_description   text NOT NULL DEFAULT '',
  description         text NOT NULL DEFAULT '',
  learning_objectives jsonb NOT NULL DEFAULT '[]'::jsonb,
  level               text NOT NULL DEFAULT 'beginner' CHECK (level IN ('beginner','intermediate','advanced')),
  estimated_minutes   integer CHECK (estimated_minutes IS NULL OR estimated_minutes >= 0),
  thumbnail_file      text,
  price_cents         integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency            char(3) NOT NULL DEFAULT 'USD',
  certificate_enabled boolean NOT NULL DEFAULT true,
  certificate_info    text NOT NULL DEFAULT '',
  gate_modules        boolean NOT NULL DEFAULT false,  -- next module needs this module's mandatory quizzes/assignments done
  is_published        boolean NOT NULL DEFAULT false,
  archived_at         timestamptz,
  position            integer NOT NULL DEFAULT 0,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courses_published_idx ON courses (is_published, archived_at);
CREATE TRIGGER courses_updated BEFORE UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE modules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (length(btrim(title)) >= 2),
  description text NOT NULL DEFAULT '',
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX modules_course_idx ON modules (course_id, position);
CREATE TRIGGER modules_updated BEFORE UPDATE ON modules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE lessons (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id          uuid NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  title              text NOT NULL CHECK (length(btrim(title)) >= 2),
  description        text NOT NULL DEFAULT '',
  content            text NOT NULL DEFAULT '',            -- plain text, rendered escaped
  lesson_type        text NOT NULL DEFAULT 'video' CHECK (lesson_type IN ('video','reading')),
  position           integer NOT NULL DEFAULT 0,
  is_required        boolean NOT NULL DEFAULT true,
  duration_seconds   integer CHECK (duration_seconds IS NULL OR duration_seconds > 0),  -- video length (admin supplied)
  required_seconds   integer NOT NULL DEFAULT 30 CHECK (required_seconds >= 5),         -- reading minimum time
  completion_percent integer NOT NULL DEFAULT 90 CHECK (completion_percent BETWEEN 50 AND 100),
  video_provider     text NOT NULL DEFAULT 'none' CHECK (video_provider IN ('none','local','bunny')),
  video_ref          text,                                 -- local: stored filename; bunny: video GUID
  video_mime         text,
  video_size_bytes   bigint,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (video_provider = 'none' OR video_ref IS NOT NULL)
);
CREATE INDEX lessons_module_idx ON lessons (module_id, position);
CREATE TRIGGER lessons_updated BEFORE UPDATE ON lessons FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE lesson_resources (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id     uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  title         text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('file','link')),
  file_name     text,            -- stored name on disk
  original_name text,
  mime          text,
  size_bytes    bigint,
  url           text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'file' AND file_name IS NOT NULL) OR (kind = 'link' AND url IS NOT NULL))
);
CREATE INDEX lesson_resources_lesson_idx ON lesson_resources (lesson_id);

-- ---------- enrolment & progress ----------
CREATE TABLE coupons (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL CHECK (code = upper(code) AND length(code) BETWEEN 3 AND 40),
  description      text NOT NULL DEFAULT '',
  discount_type    text NOT NULL CHECK (discount_type IN ('percent','fixed')),
  discount_value   integer NOT NULL,       -- percent (1-100) or amount in cents
  starts_at        timestamptz,
  expires_at       timestamptz,
  max_redemptions  integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  per_user_limit   integer NOT NULL DEFAULT 1 CHECK (per_user_limit > 0),
  is_active        boolean NOT NULL DEFAULT true,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((discount_type = 'percent' AND discount_value BETWEEN 1 AND 100) OR (discount_type = 'fixed' AND discount_value > 0)),
  CHECK (starts_at IS NULL OR expires_at IS NULL OR expires_at > starts_at)
);
CREATE UNIQUE INDEX coupons_code_uq ON coupons (code);
CREATE TRIGGER coupons_updated BEFORE UPDATE ON coupons FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE coupon_courses (            -- no rows for a coupon = valid for every course
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  PRIMARY KEY (coupon_id, course_id)
);

CREATE TABLE enrollments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id        uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','suspended','cancelled')),
  source           text NOT NULL CHECK (source IN ('free','coupon','payment','admin')),
  price_paid_cents integer NOT NULL DEFAULT 0 CHECK (price_paid_cents >= 0),
  coupon_id        uuid REFERENCES coupons(id) ON DELETE SET NULL,
  enrolled_at      timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  last_accessed_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, course_id)
);
CREATE INDEX enrollments_course_idx ON enrollments (course_id);
CREATE TRIGGER enrollments_updated BEFORE UPDATE ON enrollments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE coupon_redemptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id     uuid NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id     uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  discount_cents integer NOT NULL CHECK (discount_cents >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coupon_id, enrollment_id)
);
CREATE INDEX coupon_redemptions_user_idx ON coupon_redemptions (coupon_id, user_id);

CREATE TABLE lesson_progress (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id     uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  lesson_id         uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  covered           jsonb NOT NULL DEFAULT '[]'::jsonb,        -- merged [start,end] second ranges truly watched
  covered_seconds   numeric(10,2) NOT NULL DEFAULT 0,
  watched_seconds   numeric(10,2) NOT NULL DEFAULT 0,          -- reading dwell time
  last_position     numeric(10,2) NOT NULL DEFAULT 0,
  last_heartbeat_at timestamptz,
  completed_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, lesson_id)
);
CREATE TRIGGER lesson_progress_updated BEFORE UPDATE ON lesson_progress FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- assessments ----------
CREATE TABLE assignments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id         uuid NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  title             text NOT NULL CHECK (length(btrim(title)) >= 2),
  instructions      text NOT NULL DEFAULT '',
  due_at            timestamptz,
  allow_late        boolean NOT NULL DEFAULT false,
  max_points        integer NOT NULL DEFAULT 100 CHECK (max_points > 0),
  pass_points       integer NOT NULL DEFAULT 50 CHECK (pass_points >= 0),
  is_mandatory      boolean NOT NULL DEFAULT true,
  position          integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (pass_points <= max_points)
);
CREATE INDEX assignments_module_idx ON assignments (module_id);
CREATE TRIGGER assignments_updated BEFORE UPDATE ON assignments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE assignment_submissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_no    integer NOT NULL DEFAULT 1,
  file_name     text NOT NULL,
  original_name text NOT NULL,
  mime          text NOT NULL,
  size_bytes    bigint NOT NULL,
  note          text NOT NULL DEFAULT '',
  is_late       boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','needs_revision')),
  grade         integer CHECK (grade IS NULL OR grade >= 0),
  feedback      text NOT NULL DEFAULT '',
  reviewed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   timestamptz,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, enrollment_id, attempt_no)
);
CREATE INDEX submissions_status_idx ON assignment_submissions (status, submitted_at);
CREATE INDEX submissions_user_idx ON assignment_submissions (user_id);

CREATE TABLE quizzes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_id     uuid REFERENCES modules(id) ON DELETE CASCADE,
  kind          text NOT NULL DEFAULT 'module' CHECK (kind IN ('module','final')),
  title         text NOT NULL CHECK (length(btrim(title)) >= 2),
  description   text NOT NULL DEFAULT '',
  pass_percent  integer NOT NULL DEFAULT 70 CHECK (pass_percent BETWEEN 1 AND 100),
  max_attempts  integer CHECK (max_attempts IS NULL OR max_attempts > 0),
  is_mandatory  boolean NOT NULL DEFAULT true,
  position      integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'module' AND module_id IS NOT NULL) OR (kind = 'final' AND module_id IS NULL))
);
CREATE UNIQUE INDEX quizzes_one_final_per_course ON quizzes (course_id) WHERE kind = 'final';
CREATE INDEX quizzes_course_idx ON quizzes (course_id);
CREATE TRIGGER quizzes_updated BEFORE UPDATE ON quizzes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE quiz_questions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id     uuid NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  prompt      text NOT NULL CHECK (length(btrim(prompt)) >= 3),
  kind        text NOT NULL CHECK (kind IN ('mcq','true_false')),
  explanation text NOT NULL DEFAULT '',
  points      integer NOT NULL DEFAULT 1 CHECK (points > 0),
  position    integer NOT NULL DEFAULT 0
);
CREATE INDEX quiz_questions_quiz_idx ON quiz_questions (quiz_id, position);

CREATE TABLE quiz_options (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
  text        text NOT NULL CHECK (length(btrim(text)) >= 1),
  is_correct  boolean NOT NULL DEFAULT false,
  position    integer NOT NULL DEFAULT 0
);
CREATE INDEX quiz_options_question_idx ON quiz_options (question_id, position);
CREATE UNIQUE INDEX quiz_options_one_correct ON quiz_options (question_id) WHERE is_correct;

CREATE TABLE quiz_attempts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id       uuid NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_no    integer NOT NULL,
  answers       jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_points  integer NOT NULL,
  max_points    integer NOT NULL,
  percent       numeric(5,2) NOT NULL,
  passed        boolean NOT NULL,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quiz_id, enrollment_id, attempt_no)
);
CREATE INDEX quiz_attempts_user_idx ON quiz_attempts (user_id);

-- ---------- payments & certificates ----------
CREATE TABLE certificate_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  config     jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX certificate_templates_one_active ON certificate_templates (is_active) WHERE is_active;
CREATE TRIGGER certificate_templates_updated BEFORE UPDATE ON certificate_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE certificate_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','payment_pending','paid','issued','rejected','cancelled')),
  price_cents   integer NOT NULL CHECK (price_cents >= 0),
  currency      char(3) NOT NULL DEFAULT 'USD',
  admin_note    text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX certificate_requests_one_open ON certificate_requests (enrollment_id)
  WHERE status IN ('requested','payment_pending','paid');
CREATE TRIGGER certificate_requests_updated BEFORE UPDATE ON certificate_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE payments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  purpose                text NOT NULL CHECK (purpose IN ('course','certificate')),
  course_id              uuid REFERENCES courses(id) ON DELETE RESTRICT,
  enrollment_id          uuid REFERENCES enrollments(id) ON DELETE RESTRICT,
  certificate_request_id uuid REFERENCES certificate_requests(id) ON DELETE RESTRICT,
  provider               text NOT NULL CHECK (provider IN ('alfalah','manual')),
  merchant_order_id      text NOT NULL UNIQUE,        -- our reference sent to the gateway
  provider_ref           text,                        -- gateway transaction id
  amount_cents           integer NOT NULL CHECK (amount_cents > 0),
  currency               char(3) NOT NULL,
  status                 text NOT NULL DEFAULT 'created'
                         CHECK (status IN ('created','pending','succeeded','failed','cancelled','refund_pending','refunded')),
  failure_reason         text,
  verified_at            timestamptz,
  verified_by            uuid REFERENCES users(id) ON DELETE SET NULL,   -- admin, for manual payments
  note                   text NOT NULL DEFAULT '',
  idempotency_key        text,
  raw                    jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_provider_ref_uq ON payments (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX payments_idempotency_uq ON payments (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX payments_one_success_per_request ON payments (certificate_request_id)
  WHERE status = 'succeeded' AND certificate_request_id IS NOT NULL;
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);
CREATE TRIGGER payments_updated BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE payment_events (               -- every gateway callback/verification, for duplicate protection & audit
  id         bigserial PRIMARY KEY,
  payment_id uuid REFERENCES payments(id) ON DELETE CASCADE,
  provider   text NOT NULL,
  event_id   text,
  kind       text NOT NULL,
  payload    jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_events_dedupe ON payment_events (provider, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE certificates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id      text NOT NULL UNIQUE,                 -- the Certificate ID shown on the PDF / verification page
  enrollment_id  uuid NOT NULL UNIQUE REFERENCES enrollments(id) ON DELETE RESTRICT,   -- one certificate per enrolment
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  course_id      uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  request_id     uuid REFERENCES certificate_requests(id) ON DELETE SET NULL,
  template_id    uuid REFERENCES certificate_templates(id) ON DELETE SET NULL,
  student_name   text NOT NULL,                        -- snapshot at issue time
  course_title   text NOT NULL,                        -- snapshot at issue time
  completed_at   timestamptz NOT NULL,
  issued_at      timestamptz NOT NULL DEFAULT now(),
  issued_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','revoked')),
  revoked_at     timestamptz,
  revoked_reason text
);
CREATE INDEX certificates_user_idx ON certificates (user_id);

-- ---------- notifications, email, settings, audit ----------
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  link       text,
  is_read    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, is_read, created_at DESC);

CREATE TABLE email_outbox (                 -- integration point: a mailer (SMTP) drains this queue
  id         bigserial PRIMARY KEY,
  to_email   text NOT NULL,
  subject    text NOT NULL,
  body_text  text NOT NULL,
  status     text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','skipped')),
  error      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz
);
CREATE INDEX email_outbox_status_idx ON email_outbox (status, created_at);

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text,
  details    jsonb,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

-- ---------- reference data ----------
INSERT INTO settings (key, value) VALUES
  ('certificate_price_cents', '2000'::jsonb),     -- USD 20, changeable by an administrator
  ('certificate_currency',    '"USD"'::jsonb);

INSERT INTO certificate_templates (name, config, is_active) VALUES (
  'Fairy Folio default',
  '{
    "heading": "Certificate of Completion",
    "preText": "This is to certify that",
    "postText": "has successfully completed the course",
    "footerText": "Issued by The Fairy Folio",
    "signatoryName": "",
    "signatoryTitle": "Authorized Signatory",
    "primaryColor": "#6B5083",
    "accentColor": "#D5799E",
    "backgroundColor": "#FFFBF1",
    "showLogo": true
  }'::jsonb,
  true
);

INSERT INTO course_categories (name, slug, position) VALUES
  ('Illustration', 'illustration', 1),
  ('Character & Concept Art', 'character-concept-art', 2),
  ('Design & Publishing', 'design-publishing', 3),
  ('Professional Skills', 'professional-skills', 4);
