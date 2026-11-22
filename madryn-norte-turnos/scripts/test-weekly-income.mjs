// Integration regression test. Requires `pnpm start` with LOCAL D1 only.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";
import { randomUUID, randomBytes, pbkdf2Sync } from "node:crypto";
import { weekRange } from "../lib/report-week.ts";
import { operatingSummary } from "../lib/operating-summary.ts";

assert.equal(weekRange("2026-11-22").weekStart, "2026-11-16");
assert.equal(weekRange("2026-11-22").from, "2026-11-16T03:00:00.000Z");
assert.equal(weekRange("2026-11-22").to, "2026-11-23T03:00:00.000Z");
assert.equal(weekRange("2026-02-30"), null);
assert.equal(operatingSummary([]).count, 0);
const files = globSync(
  ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite",
).filter((file) => !file.endsWith("metadata.sqlite"));
assert.equal(files.length, 1, "Expected exactly one LOCAL D1 test database");
const db = new DatabaseSync(files[0]);
db.exec("PRAGMA foreign_keys=ON");
const id = `qa-weekly-${randomUUID()}`;
const password = randomUUID();
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 100000, 32, "sha256").toString(
  "base64",
);
const week = "2040-01-02";
const base = "http://127.0.0.1:8787";
let cookie = "";
const post = async (path, body) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
const report = async () => {
  const response = await fetch(`${base}/api/weekly-income?week=${week}`, {
    headers: { cookie },
  });
  assert.equal(response.status, 200);
  return response.json();
};
try {
  assert.equal(
    (await fetch(`${base}/api/weekly-income?week=${week}`)).status,
    401,
  );
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS count FROM buffet_weekly WHERE week_start=?")
      .get(week).count,
    0,
    "Test week must be empty",
  );
  db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,password_salt,role,active,must_change_password) VALUES (?,?,?,?,?,'administrador',1,0)",
  ).run(id, id, "Prueba semanal", hash, salt.toString("base64"));
  const login = await post("/api/auth/login", { username: id, password });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  const booking = (suffix, type, mode, status, price, hours) =>
    db
      .prepare(
        "INSERT INTO reservations(id,client_name,court_id,booking_type_id,starts_at,ends_at,status,color,payment_mode,list_price,final_price,created_by,series_id) VALUES (?,?,'court-main',?,'2040-01-03T15:00:00.000Z',?,?,?,?,?,?,?,?)",
      )
      .run(
        `${id}-${suffix}`,
        `Prueba ${suffix}`,
        type,
        `2040-01-03T${15 + hours}:00:00.000Z`,
        status,
        "#BFD7F2",
        mode,
        price,
        price,
        id,
        mode === "mensual" ? `${id}-series` : null,
      );
  booking("turn", "type-rental", "por_encuentro", "confirmado", 40000, 1);
  booking("monthly", "type-fixed", "mensual", "confirmado", 0, 2);
  booking("canceled", "type-rental", "por_encuentro", "cancelado", 40000, 1);
  booking("blocked", "type-block", "bonificado", "confirmado", 0, 1);
  const payment = (suffix, reservationId, seriesId, amount, paidAt) =>
    db
      .prepare(
        "INSERT INTO payments(id,reservation_id,series_id,amount,method,paid_at,created_by) VALUES (?,?,?,?, 'efectivo',?,?)",
      )
      .run(`${id}-${suffix}`, reservationId, seriesId, amount, paidAt, id);
  payment("old", `${id}-turn`, null, 10000, "2039-12-31T12:00:00.000Z");
  payment("thisweek", `${id}-turn`, null, 20000, "2040-01-03T18:00:00.000Z");
  payment("sub", null, `${id}-series`, 50000, "2040-01-03T18:00:00.000Z");
  let result = await report();
  assert.equal(result.summary.count, 2);
  assert.equal(result.summary.hours, 3);
  assert.equal(result.summary.pending, 10000);
  assert.equal(result.turnIncome, 70000);
  assert.equal(result.subscriptionIncome, 50000);
  assert.equal(result.buffet, null);
  assert.equal(
    (await post("/api/weekly-income", { week, amount: 100000, version: 0 }))
      .status,
    200,
  );
  result = await report();
  assert.equal(result.totalIncome, 170000);
  assert.equal(result.buffet.version, 1);
  assert.equal(
    (await post("/api/weekly-income", { week, amount: 120000, version: 1 }))
      .status,
    200,
  );
  result = await report();
  assert.equal(result.totalIncome, 190000);
  assert.equal(result.buffet.amount, 120000);
  assert.equal(result.buffet.version, 2);
  assert.equal(
    (await post("/api/weekly-income", { week, amount: 999999, version: 1 }))
      .status,
    409,
  );
  assert.equal(
    (await post("/api/weekly-income", { week, amount: -1, version: 2 })).status,
    400,
  );
  const receipt = {
    requestId: randomUUID(),
    reservationId: `${id}-turn`,
    amount: 5000,
    paidAt: "2040-01-04T18:00:00.000Z",
    method: "mercado_pago",
  };
  assert.equal((await post("/api/payments", receipt)).status, 201);
  assert.equal((await post("/api/payments", receipt)).status, 200);
  result = await report();
  assert.equal(result.turnIncome, 75000);
  assert.equal(result.totalIncome, 195000);
  assert.equal(result.summary.pending, 5000);
  db.prepare("UPDATE users SET role='consulta' WHERE id=?").run(id);
  assert.equal(
    (await post("/api/weekly-income", { week, amount: 0, version: 2 })).status,
    403,
  );
  console.log(
    "PASS: weekly boundaries, counts, canceled/blocked exclusions, cross-week payments, monthly payment once, buffet overwrite, stale edit rejection, invalid amounts, idempotent receipts, permissions.",
  );
} finally {
  db.prepare("DELETE FROM audit_log WHERE user_id=?").run(id);
  db.prepare("DELETE FROM payments WHERE created_by=?").run(id);
  db.prepare("DELETE FROM buffet_weekly WHERE updated_by=?").run(id);
  db.prepare("DELETE FROM reservations WHERE created_by=?").run(id);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
  db.prepare("DELETE FROM users WHERE id=?").run(id);
  db.close();
}
