-- What was done to each data pipeline on /cmd. A pipeline's switch is its
-- newest on or off event; with none it is on. Read by the Worker's cron,
-- /api/walk and, through /api/pipelines, scripts/pipeline.mjs.
-- Not touched by reseed-d1.mjs or load-semester.mjs.
CREATE TABLE pipeline_events (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,  -- epoch milliseconds
  pipeline TEXT NOT NULL,     -- an id in pipelines/registry.json
  action   TEXT NOT NULL CHECK (action IN ('on', 'off', 'run', 'publish')),
  detail   TEXT               -- the semester, for publish
);
