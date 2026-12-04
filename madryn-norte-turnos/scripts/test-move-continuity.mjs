// Integration test against the local D1 only; all temporary rows are removed.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";
import { randomUUID, randomBytes, pbkdf2Sync } from "node:crypto";
import { firstRecurringOverlap } from "../lib/recurring-overlap.ts";

const pattern = {
  weekday: 3,
  localTime: "23:30",
  durationMinutes: 90,
  startsOn: "2045-01-01",
  endsOn: null,
};
assert.equal(
  firstRecurringOverlap(pattern, {
    ...pattern,
    weekday: 4,
    localTime: "00:30",
  }),
  "2045-01-04",
);
assert.equal(
  firstRecurringOverlap(pattern, {
    ...pattern,
    weekday: 4,
    localTime: "01:00",
  }),
  null,
);
assert.equal(
  firstRecurringOverlap(pattern, { ...pattern, startsOn: "2099-01-01" }),
  "2099-01-07",
);

const files = globSync(
  ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite",
).filter((f) => !f.endsWith("metadata.sqlite"));
assert.equal(files.length, 1);
const db = new DatabaseSync(files[0]);
db.exec("PRAGMA foreign_keys=ON");
const id = "qa-move-" + randomUUID(),
  password = randomUUID(),
  salt = randomBytes(16);
let cookie = "";
const request = (path, method = "GET", body) =>
  fetch("http://127.0.0.1:8787" + path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
const first = "2045-04-05T18:00:00.000Z";
const plus = (days, time = first) =>
  new Date(Date.parse(time) + days * 86400000).toISOString();
const end = (start) => new Date(Date.parse(start) + 3600000).toISOString();
const data = async (days) => {
  const from = plus(days).slice(0, 10) + "T03:00:00.000Z";
  const response = await request(
    "/api/dashboard?" + new URLSearchParams({ from, to: plus(7, from) }),
  );
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
const create = async (name, start = first, extra = {}) => {
  const response = await request("/api/reservations", "POST", {
    clientName: name,
    courtId: "court-main",
    bookingTypeId: "type-fixed",
    startsAt: start,
    endsAt: end(start),
    listPrice: 40000,
    repeatWeekly: true,
    coverage: [{ staffId: "staff-juan" }],
    ...extra,
  });
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()).reservation;
};
const row = (rid) =>
  db.prepare("SELECT * FROM reservations WHERE id=?").get(rid);
try {
  db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,password_salt,role,active,must_change_password) VALUES (?,?,?,?,?,'administrador',1,0)",
  ).run(
    id,
    id,
    "Prueba mover fijo",
    pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64"),
    salt.toString("base64"),
  );
  const login = await request("/api/auth/login", "POST", {
    username: id,
    password,
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  const original = await create("Continuidad QA");
  const week = await data(7);
  const second = week.reservations.find(
    (r) => r.recurrenceId === original.recurrenceId,
  );
  await data(14);
  await data(21);
  await data(7 * 160);
  const cancel = db
    .prepare(
      "SELECT id FROM reservations WHERE recurrence_id=? AND starts_at=?",
    )
    .get(original.recurrenceId, plus(14));
  assert.equal(
    (await request(`/api/reservations/${cancel.id}?scope=one`, "DELETE"))
      .status,
    200,
  );
  const receipt = await request("/api/payments", "POST", {
    reservationId: second.id,
    amount: 5000,
    recipient: "madryn_norte",
    method: "transferencia",
    paymentKind: "seña",
  });
  assert.equal(receipt.status, 201);
  const paymentId = (await receipt.json()).payment.id;
  const moved = plus(8);
  const missingChoice = await request(
    `/api/reservations/${second.id}`,
    "PATCH",
    { startsAt: moved, endsAt: end(moved), version: second.version },
  );
  assert.equal(missingChoice.status, 400);
  // A provisional move shifts personnel but does not change subsequent weeks.
  let response = await request(`/api/reservations/${second.id}`, "PATCH", {
    startsAt: moved,
    endsAt: end(moved),
    version: second.version,
    moveScope: "one",
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(
    db
      .prepare("SELECT starts_at FROM work_logs WHERE reservation_id=?")
      .get(second.id).starts_at,
    moved,
  );
  assert.equal(
    db
      .prepare("SELECT local_time FROM recurring_rules WHERE id=?")
      .get(original.recurrenceId).local_time,
    "15:00",
  );
  // Permanently move that exception: subsequent occurrences use the NEW rule's
  // clock/day, rather than shifting relative to the temporary exception.
  const permanent = plus(9);
  response = await request(`/api/reservations/${second.id}`, "PATCH", {
    startsAt: permanent,
    endsAt: end(permanent),
    version: row(second.id).version,
    moveScope: "series",
  });
  assert.equal(response.status, 200, await response.clone().text());
  const nextRule = (await response.json()).reservation.recurrenceId;
  assert.notEqual(nextRule, original.recurrenceId);
  assert.equal(row(original.id).starts_at, first, "Past reservation unchanged");
  assert.equal(row(second.id).starts_at, permanent);
  assert.equal(
    db.prepare("SELECT reservation_id FROM payments WHERE id=?").get(paymentId)
      .reservation_id,
    second.id,
  );
  assert.equal(
    db
      .prepare("SELECT starts_at FROM work_logs WHERE reservation_id=?")
      .get(second.id).starts_at,
    permanent,
  );
  assert.equal(
    db.prepare("SELECT ends_on FROM recurring_rules WHERE id=?").get(nextRule)
      .ends_on,
    null,
  );
  const visible = await data(7);
  assert.ok(
    visible.reservations.some(
      (r) => r.id === second.id && r.startsAt === permanent,
    ),
  );
  assert.ok(
    !(await data(14)).reservations.some((r) => r.recurrenceId === nextRule),
    "Deleted exception stays deleted on its new weekday",
  );
  assert.ok(
    (await data(21)).reservations.some(
      (r) => r.recurrenceId === nextRule && r.startsAt === plus(23),
    ),
  );
  assert.ok(
    (await data(7 * 200)).reservations.some(
      (r) => r.recurrenceId === nextRule && r.startsAt === plus(7 * 200 + 2),
    ),
  );
  assert.ok((await data(0)).reservations.some((r) => r.id === original.id));
  // Never-opened weeks are checked against OTHER permanent rules, even far away.
  const competing = await create("Otro fijo QA", plus(7 * 220 + 3));
  const beforeReject = row(second.id);
  response = await request(`/api/reservations/${second.id}`, "PATCH", {
    startsAt: plus(10),
    endsAt: end(plus(10)),
    version: beforeReject.version,
    moveScope: "series",
  });
  assert.equal(response.status, 409, await response.clone().text());
  assert.equal(row(second.id).starts_at, beforeReject.starts_at);
  assert.equal(row(second.id).recurrence_id, nextRule);
  assert.equal(
    db.prepare("SELECT active FROM recurring_rules WHERE id=?").get(nextRule)
      .active,
    1,
  );
  assert.ok(competing.recurrenceId);
  await create("Reserva puntual futura QA", plus(7 * 230 + 4), {
    repeatWeekly: false,
    bookingTypeId: "type-rental",
  });
  response = await request(`/api/reservations/${second.id}`, "PATCH", {
    startsAt: plus(11),
    endsAt: end(plus(11)),
    version: beforeReject.version,
    moveScope: "series",
  });
  assert.equal(
    response.status,
    409,
    "A one-off reservation in a never-opened future week blocks the permanent move",
  );
  assert.equal(row(second.id).recurrence_id, nextRule);
  // The general edit form can also change court and duration with continuity.
  const currentCoverage = db
    .prepare(
      "SELECT id,staff_id AS staffId,starts_at AS startsAt,ends_at AS endsAt,function_name AS functionName FROM work_logs WHERE reservation_id=?",
    )
    .all(second.id);
  response = await request(`/api/reservations/${second.id}`, "PATCH", {
    startsAt: permanent,
    endsAt: new Date(Date.parse(permanent) + 7200000).toISOString(),
    courtId: "court-multi",
    coverage: currentCoverage,
    version: beforeReject.version,
    moveScope: "series",
  });
  assert.equal(response.status, 200, await response.clone().text());
  const finalRule = (await response.json()).reservation.recurrenceId;
  const future = (await data(7 * 201)).reservations.find(
    (r) => r.recurrenceId === finalRule,
  );
  assert.equal(future.courtId, "court-multi");
  assert.equal(
    Date.parse(future.endsAt) - Date.parse(future.startsAt),
    7200000,
  );
  assert.equal(future.coverage[0].id, "staff-juan");
  console.log(
    "PASS: provisional/permanent moves, history and deposits retained, coverage follows, deleted exceptions retained, infinite future recurrence, conflict rollback, changed court/duration.",
  );
} finally {
  db.prepare("DELETE FROM audit_log WHERE user_id=?").run(id);
  db.prepare("DELETE FROM payments WHERE created_by=?").run(id);
  db.prepare("DELETE FROM work_logs WHERE created_by=?").run(id);
  db.prepare("DELETE FROM reservations WHERE created_by=?").run(id);
  db.prepare(
    "DELETE FROM recurring_exceptions WHERE rule_id IN (SELECT id FROM recurring_rules WHERE created_by=?)",
  ).run(id);
  db.prepare("DELETE FROM recurring_rules WHERE created_by=?").run(id);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
  db.prepare("DELETE FROM users WHERE id=?").run(id);
  db.close();
}
