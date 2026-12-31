-- Indexes for full-table scans in the swap matcher, plus triggers that bump
-- `match_version` in `swap_state` whenever data that can create a new match
-- changes, so idle cron runs skip re-reading the whole matching graph.

CREATE INDEX idx_matches_sem ON matches(sem);
CREATE INDEX idx_contact_log_kind ON contact_log(kind, student_id, at);

-- Signals to runSwapJob that the match_dirty_* triggers are installed; until
-- this migration is applied, a NULL match_version keeps matching running.
INSERT OR IGNORE INTO swap_state (key, value) VALUES ('match_version', '1');

CREATE TRIGGER match_dirty_request_insert AFTER INSERT ON requests
WHEN NEW.status = 'open'
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_request_update AFTER UPDATE OF status, have_code, have_index ON requests
WHEN NEW.status = 'open'
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_want_insert AFTER INSERT ON request_wants
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_want_update AFTER UPDATE OF code, index_key, rank, choice ON request_wants
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_want_delete AFTER DELETE ON request_wants
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_match_update AFTER UPDATE OF status, asked_at ON matches
WHEN OLD.status IN ('proposed', 'accepted')
  AND (NEW.status <> OLD.status OR (OLD.asked_at IS NOT NULL AND NEW.asked_at IS NULL))
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_match_delete AFTER DELETE ON matches
WHEN OLD.status IN ('proposed', 'accepted')
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_student_update AFTER UPDATE OF consent_version, blocked_at ON students
WHEN NEW.consent_version IS NOT NULL AND NEW.blocked_at IS NULL
  AND (OLD.consent_version IS NOT NEW.consent_version OR OLD.blocked_at IS NOT NULL)
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;

CREATE TRIGGER match_dirty_contact_delete AFTER DELETE ON contact_log
WHEN OLD.kind = 'contact'
BEGIN
  INSERT INTO swap_state (key, value) VALUES ('match_version', '1')
  ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(swap_state.value AS INTEGER) + 1 AS TEXT);
END;
