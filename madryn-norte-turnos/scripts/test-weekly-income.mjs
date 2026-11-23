// Integration regression test. Requires `pnpm start` with LOCAL D1 only.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";
import { randomUUID, randomBytes, pbkdf2Sync } from "node:crypto";
import { weekRange } from "../lib/report-week.ts";
import { operatingSummary } from "../lib/operating-summary.ts";
import { overlapHours } from "../lib/work-hours.ts";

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
  const sale = {
    id: randomUUID(),
    week,
    amount: 10000,
    notes: "Acumulado libre",
    version: 0,
  };
  assert.equal((await post("/api/buffet-sales", sale)).status, 201);
  assert.equal((await post("/api/buffet-sales", sale)).status, 200);
  result = await report();
  assert.equal(result.buffet.amount, 130000);
  assert.equal(result.totalIncome, 205000);
  assert.equal(result.buffetSales.length, 1);
  const patchSale = async (body) =>
    fetch(base + "/api/buffet-sales", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await patchSale({ ...sale, amount: 12000, version: 1 })).status,
    200,
  );
  assert.equal(
    (await patchSale({ ...sale, amount: 13000, version: 1 })).status,
    409,
  );
  result = await report();
  assert.equal(result.buffet.amount, 132000);
  assert.equal(
    (await patchSale({ ...sale, amount: 12000, version: 2, voided: true }))
      .status,
    200,
  );
  result = await report();
  assert.equal(result.buffet.amount, 120000);
  assert.equal(result.buffetSales.length, 0);
  assert.equal(
    (
      await post("/api/buffet-sales", {
        ...sale,
        id: randomUUID(),
        soldOn: "2040-02-01",
      })
    ).status,
    400,
  );
  const cover = {
    reservationId: `${id}-turn`,
    staffId: "staff-juan",
    startsAt: "2040-01-03T23:00:00.000Z",
    endsAt: "2040-01-04T04:00:00.000Z",
    functionName: "Cobertura de prueba",
  };
  assert.equal((await post("/api/work-logs", cover)).status, 201);
  const extra = {
    staffId: "staff-juan",
    startsAt: "2040-01-05T15:00:00.000Z",
    endsAt: "2040-01-05T17:00:00.000Z",
    functionName: "Adicional de prueba",
  };
  assert.equal((await post("/api/work-logs", extra)).status, 201);
  assert.equal((await post("/api/work-logs", extra)).status, 409);
  const dashboardResponse = await fetch(
    `${base}/api/dashboard?from=2040-01-02T03:00:00.000Z&to=2040-01-09T03:00:00.000Z`,
    { headers: { cookie } },
  );
  assert.equal(dashboardResponse.status, 200);
  const dashboard = await dashboardResponse.json();
  assert.equal(
    dashboard.reservations.find((item) => item.id === `${id}-turn`)
      .coverageHours,
    5,
  );
  assert.equal(dashboard.summary.staffHours, 7);
  assert.equal(
    overlapHours(
      cover.startsAt,
      cover.endsAt,
      Date.parse("2040-01-03T03:00:00Z"),
      Date.parse("2040-01-04T03:00:00Z"),
    ),
    4,
  );
  assert.equal(
    overlapHours(
      cover.startsAt,
      cover.endsAt,
      Date.parse("2040-01-04T03:00:00Z"),
      Date.parse("2040-01-05T03:00:00Z"),
    ),
    1,
  );
  // One save creates the booking, its staff and an initial deposit.
  const combined = await post("/api/reservations", {
    clientName: "Reserva completa de prueba",
    courtId: "court-multi",
    bookingTypeId: "type-rental",
    startsAt: "2040-01-06T15:00:00.000Z",
    endsAt: "2040-01-06T16:00:00.000Z",
    listPrice: 25000,
    coverage: [{ staffId: "staff-juan" }],
    depositAmount: 5000,
    depositRecipient: "buffet_madryn_norte",
    depositMethod: "transferencia",
  });
  assert.equal(combined.status, 201, await combined.clone().text());
  const combinedId = (await combined.json()).reservation.id;
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS count FROM work_logs WHERE reservation_id=?")
      .get(combinedId).count,
    1,
  );
  const deposit = db
    .prepare("SELECT * FROM payments WHERE reservation_id=?")
    .get(combinedId);
  assert.equal(deposit.payment_kind, "seña");
  assert.equal(deposit.recipient, "buffet_madryn_norte");
  assert.equal(deposit.amount, 5000);
  db.prepare(
    "UPDATE payments SET paid_at='2040-01-06T15:00:00.000Z' WHERE id=?",
  ).run(deposit.id);
  const edit = async (body) =>
    fetch(base + "/api/reservations/" + combinedId, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  const originalLog = db
    .prepare("SELECT * FROM work_logs WHERE reservation_id=?")
    .get(combinedId);
  const staffPayload = [
    {
      id: originalLog.id,
      staffId: originalLog.staff_id,
      startsAt: originalLog.starts_at,
      endsAt: originalLog.ends_at,
    },
    {
      staffId: db
        .prepare(
          "SELECT id FROM staff WHERE active=1 AND id!='staff-juan' LIMIT 1",
        )
        .get().id,
    },
  ];
  const edited = await edit({
    version: 1,
    bookingTypeId: "type-birthday",
    coverage: staffPayload,
  });
  assert.equal(edited.status, 200, await edited.clone().text());
  assert.equal(
    db
      .prepare("SELECT booking_type_id FROM reservations WHERE id=?")
      .get(combinedId).booking_type_id,
    "type-birthday",
  );
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS count FROM work_logs WHERE reservation_id=?")
      .get(combinedId).count,
    2,
  );
  // Invalid personnel cannot partially change the reservation.
  assert.equal(
    (
      await edit({
        version: 2,
        clientName: "No debe guardarse",
        coverage: [{ staffId: "missing" }],
      })
    ).status,
    400,
  );
  assert.equal(
    db
      .prepare("SELECT client_name FROM reservations WHERE id=?")
      .get(combinedId).client_name,
    "Reserva completa de prueba",
  );
  const doubleCourt = await post("/api/work-logs", {
    ...cover,
    reservationId: combinedId,
  });
  assert.equal(doubleCourt.status, 201);
  const check = await fetch(
    `${base}/api/dashboard?from=2040-01-02T03:00:00.000Z&to=2040-01-09T03:00:00.000Z`,
    { headers: { cookie } },
  );
  const updated = await check.json();
  assert.equal(updated.summary.staffHours, 9); // prior7 + Juan1 + Nico1; duplicate5h adds zero
  assert.equal(
    updated.reservations.find((r) => r.id === combinedId).depositPaid,
    5000,
  );
  assert.equal(
    updated.reservations.find((r) => r.id === combinedId).balance,
    20000,
  );
  const monthly = {
    requestId: randomUUID(),
    monthlyLabel: "Escuela mensual",
    period: "2040-01",
    amount: 60000,
    method: "efectivo",
    recipient: "madryn_norte",
    paymentKind: "mensual",
    paidAt: "2040-01-06T18:00:00.000Z",
  };
  const countBefore = db
    .prepare("SELECT COUNT(*) AS count FROM reservations")
    .get().count;
  assert.equal((await post("/api/payments", monthly)).status, 201);
  assert.equal((await post("/api/payments", monthly)).status, 200);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS count FROM reservations").get().count,
    countBefore,
  );
  assert.equal(
    (
      await post("/api/payments", {
        ...monthly,
        requestId: randomUUID(),
        period: "2040-99",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await post("/api/payments", {
        ...monthly,
        requestId: randomUUID(),
        recipient: "invalid",
      })
    ).status,
    400,
  );
  result = await report();
  assert.equal(result.subscriptionIncome, 110000);
  assert.equal(result.recipients.madryn_norte, 60000);
  assert.equal(result.recipients.buffet_madryn_norte, 5000);
  const staffExport = await fetch(base + "/api/export?kind=staff", {
    headers: { cookie },
  });
  assert.match(await staffExport.text(), /Horas reales sin duplicar/);
  db.prepare("UPDATE users SET role='consulta' WHERE id=?").run(id);
  assert.equal(
    (await post("/api/weekly-income", { week, amount: 0, version: 2 })).status,
    403,
  );
  console.log(
    "PASS: weekly income, monthly free income without agenda changes, deposits and recipients, combined coverage save, editable type, atomic validation, overlapping staff deduplication, reports and permissions.",
  );
} finally {
  db.prepare("DELETE FROM audit_log WHERE user_id=?").run(id);
  db.prepare("DELETE FROM payments WHERE created_by=?").run(id);
  db.prepare("DELETE FROM buffet_sales WHERE created_by=?").run(id);
  db.prepare("DELETE FROM work_logs WHERE created_by=?").run(id);
  db.prepare("DELETE FROM buffet_weekly WHERE updated_by=?").run(id);
  db.prepare("DELETE FROM reservations WHERE created_by=?").run(id);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
  db.prepare("DELETE FROM users WHERE id=?").run(id);
  db.close();
}
