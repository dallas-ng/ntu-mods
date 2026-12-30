-- A choice is one or more indexes ranked together: a time, or one index.
-- Requests from before this have neither column set, and each want is its own
-- choice: read it as coalesce(choice, rank).
ALTER TABLE request_wants ADD COLUMN choice INTEGER;
-- 1 when the choice is "any index at this time" and not these indexes only.
ALTER TABLE request_wants ADD COLUMN any_time INTEGER NOT NULL DEFAULT 0;
