-- Index swap (docs/deployment.md). A separate database from ntu-mods because it
-- holds personal data: `pnpm db:pull` and preview deployments must never see it.
-- Times are epoch milliseconds. Every row about a person hangs off students, so
-- deleting the student deletes it, apart from contact_log and activity_log, which
-- hold coded ids only.

CREATE TABLE students (
  id              TEXT PRIMARY KEY,          -- keyed hash of the email, the same after a delete
  email           TEXT NOT NULL UNIQUE,      -- lowercase @e.ntu.edu.sg
  name            TEXT,                      -- optional, shown to a match
  telegram        TEXT,                      -- proven username, shown to a match instead of email
  telegram_key    TEXT,                      -- keyed hash of the Telegram account
  auto_accept     INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT,                      -- NULL until they opt in
  consent_at      INTEGER,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,          -- the purge deletes the row after this
  blocked_at      INTEGER,
  last_emailed_at INTEGER,
  active_at       INTEGER,                   -- last change, sign-in or email answer
  -- A match said they never replied: auto accept waits until they do something.
  auto_hold       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_students_expires ON students(expires_at);
-- One Telegram account per student.
CREATE UNIQUE INDEX idx_students_telegram ON students(telegram_key);

-- One row per code sent. The id goes back to the browser that asked, so nobody
-- else can use up its attempts. network is a coded IP address, cleared once the
-- address proves real, so what is left counts codes nobody used.
CREATE TABLE login_codes (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  network    TEXT
);
CREATE INDEX idx_codes_email ON login_codes(email, created_at);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_student ON sessions(student_id);

-- open: can be matched. matched: held by a live match. stale: they did not
-- answer a match in time, so it waits until they reopen it.
CREATE TABLE requests (
  id         TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  sem        TEXT NOT NULL,                  -- "2026_2"
  have_code  TEXT NOT NULL,
  have_index TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('open','matched','stale','done','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_requests_have ON requests(sem, status, have_code, have_index);
CREATE INDEX idx_requests_student ON requests(student_id);
-- One live request per module: a student holds only one of its indexes.
CREATE UNIQUE INDEX idx_requests_live ON requests(student_id, sem, have_code)
  WHERE status IN ('open','matched','stale');

CREATE TABLE request_wants (
  request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  rank       INTEGER NOT NULL,               -- 1 is the favourite
  code       TEXT NOT NULL,
  index_key  TEXT NOT NULL,
  last_vacancies INTEGER,                    -- NULL until first read
  notified_at    INTEGER,                    -- when its last vacancy email was queued
  PRIMARY KEY (request_id, rank),
  UNIQUE (request_id, code, index_key)
) WITHOUT ROWID;

-- proposed: waiting for both to accept. accepted: contacts released. The rest
-- are final: completed, declined, expired, failed.
CREATE TABLE matches (
  id          TEXT PRIMARY KEY,
  sem         TEXT NOT NULL,
  a_request   TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  b_request   TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  a_accept_at INTEGER,
  b_accept_at INTEGER,
  status      TEXT NOT NULL CHECK (status IN ('proposed','accepted','completed','declined','expired','failed')),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  closed_at   INTEGER,
  asked_at    INTEGER,                       -- "did you swap?", NULL when not asking
  assumed     INTEGER NOT NULL DEFAULT 0,    -- completed on silence
  -- The same two requests are never proposed twice. a_request < b_request.
  UNIQUE (a_request, b_request),
  CHECK (a_request < b_request)
);
CREATE INDEX idx_matches_b ON matches(b_request);
CREATE INDEX idx_matches_status ON matches(status, expires_at);
-- A request can only be in one live match on each side; the matcher's claim
-- covers the two sides together.
CREATE UNIQUE INDEX idx_matches_live_a ON matches(a_request) WHERE status IN ('proposed','accepted');
CREATE UNIQUE INDEX idx_matches_live_b ON matches(b_request) WHERE status IN ('proposed','accepted');

-- Who was given whose contact, and who reported whom. No foreign keys: it has
-- to outlast the account, or deleting it would reset the limits and reports.
-- Ids only (a keyed hash of the address), each row deleted after 30 days.
CREATE TABLE contact_log (
  student_id TEXT NOT NULL,                  -- who got the contact, or was reported
  other_id   TEXT NOT NULL,                  -- whose it was, or who reported them
  match_id   TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('contact','not_holding','abuse')),
  at         INTEGER NOT NULL,
  PRIMARY KEY (student_id, kind, match_id, other_id)
) WITHOUT ROWID;

-- Everything students did and what became of their matches, for analytics. Kept
-- for good, whatever happens to the account, so it never holds an email address,
-- a name or a Telegram username. src/lib/server/swap/activity.ts
CREATE TABLE activity_log (
  id         INTEGER PRIMARY KEY,
  at         INTEGER NOT NULL,
  student_id TEXT NOT NULL,                  -- the keyed hash, no foreign key
  action     TEXT NOT NULL,                  -- ActivityAction, or 'match'
  detail     TEXT                            -- JSON
);
CREATE INDEX idx_activity_student ON activity_log(student_id, at);
CREATE INDEX idx_activity_action ON activity_log(action, at);

CREATE TRIGGER activity_log_kept BEFORE DELETE ON activity_log
BEGIN
  SELECT RAISE(ABORT, 'activity_log is never deleted');
END;

-- One row for each side whenever a match is made or changes state.
CREATE TRIGGER activity_match_made AFTER INSERT ON matches
BEGIN
  INSERT INTO activity_log (at, student_id, action, detail)
  SELECT unixepoch() * 1000, r.student_id, 'match', json_object(
    'match', NEW.id, 'status', NEW.status, 'request', r.id,
    'code', r.have_code, 'index', r.have_index)
  FROM requests r WHERE r.id IN (NEW.a_request, NEW.b_request);
END;

CREATE TRIGGER activity_match_changed AFTER UPDATE OF status, assumed ON matches
WHEN NEW.status <> OLD.status OR NEW.assumed <> OLD.assumed
BEGIN
  INSERT INTO activity_log (at, student_id, action, detail)
  SELECT unixepoch() * 1000, r.student_id, 'match', json_object(
    'match', NEW.id, 'status', NEW.status, 'assumed', NEW.assumed,
    'request', r.id, 'code', r.have_code, 'index', r.have_index)
  FROM requests r WHERE r.id IN (NEW.a_request, NEW.b_request);
END;

-- Email waiting to go. Everything due for one student goes out as one email.
CREATE TABLE outbox (
  id         INTEGER PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,                  -- OutboxKind in src/lib/server/swap/outbox.ts
  dedupe_key TEXT NOT NULL UNIQUE,
  payload    TEXT NOT NULL,                  -- JSON, never an email address or name
  send_after INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  sent_at    INTEGER
);
CREATE INDEX idx_outbox_due ON outbox(send_after) WHERE sent_at IS NULL;
CREATE INDEX idx_outbox_student ON outbox(student_id);

-- Anonymous, kept after the purge: what the index cards and the off-season
-- board read. No reference to a student.
CREATE TABLE index_stats (
  sem        TEXT NOT NULL,
  code       TEXT NOT NULL,
  index_key  TEXT NOT NULL,
  offered    INTEGER NOT NULL DEFAULT 0,     -- requests ever posted holding it
  wanted     INTEGER NOT NULL DEFAULT 0,     -- requests ever posted wanting it
  taken      INTEGER NOT NULL DEFAULT 0,     -- swaps completed that gave it away
  updated_at INTEGER NOT NULL,               -- last change to any request for it
  taken_at   INTEGER,                        -- last completed swap
  PRIMARY KEY (sem, code, index_key)
) WITHOUT ROWID;

-- Completed swaps, anonymous, for "taken 5 min ago" on the board.
CREATE TABLE taken_swaps (
  id      INTEGER PRIMARY KEY,
  sem     TEXT NOT NULL,
  a_code  TEXT NOT NULL,
  a_index TEXT NOT NULL,
  b_code  TEXT NOT NULL,
  b_index TEXT NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX idx_taken_sem ON taken_swaps(sem, at);

-- Small key/value state: the job lease, the vacancy cursor, daily email counts.
CREATE TABLE swap_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
