-- Cookie-free aggregate counters for site page views and installer download clicks.
CREATE TABLE IF NOT EXISTS metrics (
  event TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event, key)
);
