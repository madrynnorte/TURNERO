CREATE TABLE IF NOT EXISTS buffet_weekly (
  week_start TEXT PRIMARY KEY NOT NULL,
  amount REAL NOT NULL CHECK(amount >= 0),
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
