CREATE TABLE IF NOT EXISTS buffet_sales (
  id TEXT PRIMARY KEY NOT NULL,
  week_start TEXT NOT NULL,
  amount REAL NOT NULL CHECK(amount >= 0),
  sold_on TEXT,
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  voided INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_buffet_sales_week ON buffet_sales(week_start,voided);
