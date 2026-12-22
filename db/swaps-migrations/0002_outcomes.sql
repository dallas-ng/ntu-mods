-- After an accepted match we ask "did you swap?". Silence closes it as swapped.

ALTER TABLE matches ADD COLUMN asked_at INTEGER;                     -- NULL when not asking
ALTER TABLE matches ADD COLUMN assumed INTEGER NOT NULL DEFAULT 0;   -- closed on silence
ALTER TABLE students ADD COLUMN active_at INTEGER;                   -- last change, sign-in or email answer
ALTER TABLE students ADD COLUMN auto_hold INTEGER NOT NULL DEFAULT 0; -- a match said they never replied: auto accept waits for them
