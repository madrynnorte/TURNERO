import assert from "node:assert/strict";
import { totalStaffHours, creditedHours } from "../lib/work-hours.ts";
const at = (day, hour) => new Date(Date.UTC(2040, 0, day, hour)).toISOString();
const log = (id, person, day, start, end) => ({
  id,
  staffId: person,
  startsAt: at(day, start),
  endsAt: at(day, end),
});
const logs = [
  log("1", "yani", 2, 18, 20),
  log("2", "yani", 2, 18, 20), // both courts: 2h, not 4h
  log("3", "yani", 2, 19, 21), // partial overlap: extends by 1h
  log("4", "yani", 2, 21, 22), // adjacent
  log("5", "yani", 2, 23, 24), // gap
  log("6", "nico", 2, 18, 20), // another person still counts
];
assert.equal(totalStaffHours(logs), 7);
assert.equal(totalStaffHours([...logs].reverse()), 7);
assert.equal(
  totalStaffHours(logs, Date.parse(at(2, 19)), Date.parse(at(2, 21))),
  3,
);
assert.equal(creditedHours(logs).get("2"), 0);
assert.equal(
  totalStaffHours([
    log("outer", "yani", 2, 18, 23),
    log("inner", "yani", 2, 19, 20),
    log("next", "yani", 2, 22, 24),
  ]),
  6,
);
const overnight = [
  { id: "night", staffId: "yani", startsAt: at(2, 23), endsAt: at(3, 2) },
  { id: "second-court", staffId: "yani", startsAt: at(3, 0), endsAt: at(3, 3) },
];
assert.equal(totalStaffHours(overnight), 4);
assert.equal(
  totalStaffHours(overnight, Date.parse(at(2, 0)), Date.parse(at(3, 0))),
  1,
);
assert.equal(
  totalStaffHours(overnight, Date.parse(at(3, 0)), Date.parse(at(4, 0))),
  3,
);
assert.equal(totalStaffHours([]), 0);
console.log(
  "PASS: simultaneous courts, partial overlaps, containment, adjacent shifts, gaps, distinct people, day clipping, overnight coverage and order independence.",
);
