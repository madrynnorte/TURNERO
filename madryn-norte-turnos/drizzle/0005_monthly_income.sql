ALTER TABLE payments ADD COLUMN monthly_label TEXT;
ALTER TABLE payments ADD COLUMN recipient TEXT;
ALTER TABLE payments ADD COLUMN payment_kind TEXT NOT NULL DEFAULT 'pago';
INSERT OR IGNORE INTO booking_types (id, name, color, suggested_price)
VALUES ('type-monthly', 'Mensual', '#BFD7F2', 0);
