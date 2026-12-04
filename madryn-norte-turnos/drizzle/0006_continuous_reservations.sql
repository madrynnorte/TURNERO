ALTER TABLE reservations ADD COLUMN recurrence_id TEXT;
ALTER TABLE reservations ADD COLUMN recurrence_date TEXT;
ALTER TABLE reservations ADD COLUMN deleted_at TEXT;
CREATE UNIQUE INDEX idx_reservations_recurrence_date ON reservations(recurrence_id, recurrence_date);
CREATE TABLE recurring_rules (
  id TEXT PRIMARY KEY NOT NULL,
  series_id TEXT NOT NULL,
  template_json TEXT NOT NULL,
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  local_time TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK(duration_minutes > 0 AND duration_minutes <= 480),
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE recurring_exceptions (
  rule_id TEXT NOT NULL REFERENCES recurring_rules(id),
  on_date TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_recurring_exceptions_date ON recurring_exceptions(rule_id,on_date);
