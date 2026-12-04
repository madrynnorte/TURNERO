// Local D1 integration only. Temporary rows are removed in finally.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globSync } from "node:fs";
import { randomUUID, randomBytes, pbkdf2Sync } from "node:crypto";

const files = globSync(
  ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite",
).filter((file) => !file.endsWith("metadata.sqlite"));
assert.equal(files.length, 1);
const db = new DatabaseSync(files[0]);
db.exec("PRAGMA foreign_keys=ON");
const id = "qa-continuity-" + randomUUID();
const password = randomUUID(),
  salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 100000, 32, "sha256").toString(
  "base64",
);
const base = "http://127.0.0.1:8787";
let cookie = "";
const request = (path, method = "GET", body) =>
  fetch(base + path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
const first = "2041-02-04T18:00:00.000Z";
const plus = (days, time = first) =>
  new Date(Date.parse(time) + days * 86400000).toISOString();
const dashboard = async (days) => {
  const from = plus(days).slice(0, 10) + "T03:00:00.000Z";
  const response = await request(
    "/api/dashboard?" + new URLSearchParams({ from, to: plus(7, from) }),
  );
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
const availability = async (days) => {
  const from = plus(days).slice(0, 10) + "T03:00:00.000Z";
  const response = await request(
    "/api/public/availability?" +
      new URLSearchParams({ from, to: plus(7, from) }),
  );
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
try {
  db.prepare(
    "INSERT INTO users(id,username,display_name,password_hash,password_salt,role,active,must_change_password) VALUES (?,?,?,?,?,'administrador',1,0)",
  ).run(id, id, "Prueba continuidad", hash, salt.toString("base64"));
  const login = await request("/api/auth/login", "POST", {
    username: id,
    password,
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  const created = await request("/api/reservations", "POST", {
    clientName: "Fijo continuo QA",
    courtId: "court-main",
    bookingTypeId: "type-fixed",
    startsAt: first,
    endsAt: new Date(Date.parse(first) + 3600000).toISOString(),
    listPrice: 40000,
    repeatWeekly: true,
    coverage: [{ staffId: "staff-juan" }],
  });
  assert.equal(created.status, 201, await created.clone().text());
  const original = (await created.json()).reservation;
  assert.ok(original.recurrenceId);
  assert.equal(
    db
      .prepare("SELECT ends_on FROM recurring_rules WHERE id=?")
      .get(original.recurrenceId).ends_on,
    null,
  );
  let data = await dashboard(7);
  const second = data.reservations.find(
    (r) => r.recurrenceId === original.recurrenceId,
  );
  assert.equal(second.startsAt, plus(7));
  assert.equal(second.coverage[0].id, "staff-juan");
  const monthlyCreated = await request("/api/reservations", "POST", {
    clientName: "Mensual fijo QA",
    courtId: "court-multi",
    bookingTypeId: "type-fixed",
    startsAt: first,
    endsAt: new Date(Date.parse(first) + 3600000).toISOString(),
    paymentMode: "mensual",
    repeatWeekly: true,
    coverage: [{ staffId: "staff-juan" }],
  });
  assert.equal(monthlyCreated.status, 201, await monthlyCreated.clone().text());
  const monthlyRule = (await monthlyCreated.json()).reservation;
  const together = await dashboard(7);
  assert.equal(
    together.summary.staffHours,
    1,
    "One person on both courts is one real hour",
  );
  const monthlyNext = together.reservations.find(
    (r) => r.recurrenceId === monthlyRule.recurrenceId,
  );
  assert.equal(monthlyNext.finalPrice, 0);
  assert.equal(monthlyNext.paymentMode, "mensual");
  assert.equal(monthlyNext.seriesId, monthlyRule.seriesId);
  // Far beyond the former one-year limit, the rule remains active.
  const far = await dashboard(7 * 160);
  assert.equal(
    far.reservations.find((r) => r.recurrenceId === original.recurrenceId)
      .finalPrice,
    40000,
  );
  // Concurrent public lookups create one occurrence and one coverage only.
  await Promise.all([availability(28), availability(28)]);
  const concurrent = db
    .prepare(
      "SELECT id FROM reservations WHERE recurrence_id=? AND starts_at=?",
    )
    .all(original.recurrenceId, plus(28));
  assert.equal(concurrent.length, 1);
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS n FROM work_logs WHERE reservation_id=?")
      .get(concurrent[0].id).n,
    1,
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
  assert.equal(
    (await request("/api/reservations/" + second.id + "?scope=one", "DELETE"))
      .status,
    200,
  );
  for (let retry = 0; retry < 2; retry++) {
    data = await dashboard(7);
    assert.ok(!data.reservations.some((r) => r.id === second.id));
    const publicData = await availability(7);
    assert.ok(
      !publicData.occupied.some(
        (r) => r.courtId === "court-main" && r.slotAt === plus(7),
      ),
    );
  }
  assert.equal(
    db.prepare("SELECT reservation_id FROM payments WHERE id=?").get(paymentId)
      .reservation_id,
    second.id,
    "Deleting an occurrence must preserve the receipt and its link",
  );
  assert.ok(
    db.prepare("SELECT deleted_at FROM reservations WHERE id=?").get(second.id)
      .deleted_at,
  );
  // Moving one occurrence must not recreate its original slot.
  const moving = concurrent[0].id;
  assert.equal(
    (
      await request("/api/reservations/" + moving, "PATCH", {
        moveScope: "one",
        version: 1,
        startsAt: plus(29),
        endsAt: new Date(Date.parse(plus(29)) + 3600000).toISOString(),
      })
    ).status,
    200,
  );
  let publicData = await availability(28);
  assert.ok(
    !publicData.occupied.some(
      (r) => r.courtId === "court-main" && r.slotAt === plus(28),
    ),
  );
  assert.ok(
    publicData.occupied.some(
      (r) => r.courtId === "court-main" && r.slotAt === plus(29),
    ),
  );
  const third = far.reservations.find(
    (r) => r.recurrenceId === original.recurrenceId,
  );
  assert.equal(
    (await request("/api/reservations/" + third.id + "?scope=series", "DELETE"))
      .status,
    200,
  );
  assert.equal(
    db
      .prepare("SELECT active FROM recurring_rules WHERE id=?")
      .get(original.recurrenceId).active,
    0,
  );
  assert.ok(
    !db
      .prepare("SELECT deleted_at FROM reservations WHERE id=?")
      .get(original.id).deleted_at,
    "Earlier occurrences must remain",
  );
  const unseenPast = await dashboard(7 * 70);
  assert.ok(
    unseenPast.reservations.some(
      (r) => r.recurrenceId === original.recurrenceId,
    ),
    "Stopping a rule preserves historical weeks even if they were not opened before",
  );
  data = await dashboard(7 * 200);
  assert.ok(
    !data.reservations.some((r) => r.recurrenceId === original.recurrenceId),
  );
  publicData = await availability(7 * 200);
  assert.ok(!publicData.occupied.some((r) => r.courtId === "court-main"));
  console.log(
    "PASS: continuous recurrence beyond one year, public availability, concurrent generation, personnel, single-date exceptions, moved dates, receipts retained and continuity stop preserving earlier dates.",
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
