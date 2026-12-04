import { and, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditLog,
  recurringExceptions,
  recurringRules,
  reservations,
  reservationSlots,
  workLogs,
} from "@/db/schema";
import {
  localClock,
  localDay,
  type RecurringTemplate,
} from "@/lib/recurring-reservations";
import { firstRecurringOverlap, shiftDay } from "@/lib/recurring-overlap";
import { prepareCoverage } from "@/lib/reservation-coverage";

type Reservation = typeof reservations.$inferSelect;
type Updates = Partial<typeof reservations.$inferInsert> & {
  startsAt: string;
  endsAt: string;
  courtId: string;
};
const shifted = (value: string, delta: number) =>
  new Date(Date.parse(value) + delta).toISOString();
const slotsFor = (start: string, end: string) => {
  const slots = [];
  for (let time = Date.parse(start); time < Date.parse(end); time += 1800000)
    slots.push(new Date(time).toISOString());
  return slots;
};

export async function moveContinuity(
  db: ReturnType<typeof getDb>,
  before: Reservation,
  updates: Updates,
  coverage: Awaited<ReturnType<typeof prepareCoverage>>,
  userId: string,
) {
  const fail = (error: string) => Response.json({ error }, { status: 409 });
  const cutoff = before.recurrenceDate ?? localDay(before.startsAt);
  const [oldRule] = before.recurrenceId
    ? await db
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, before.recurrenceId))
        .limit(1)
    : [];
  if (before.recurrenceId && !oldRule)
    return fail("No se encontró la continuidad. Volvé a abrir la reserva.");
  const canonicalStart = oldRule
    ? `${cutoff}T${oldRule.localTime}:00-03:00`
    : before.startsAt;
  const delta = Date.parse(updates.startsAt) - Date.parse(canonicalStart);
  const dayDelta = Math.round(
    (Date.parse(localDay(updates.startsAt)) - Date.parse(cutoff)) / 86400000,
  );
  const duration =
    (Date.parse(updates.endsAt) - Date.parse(updates.startsAt)) / 60000;
  const ruleId = crypto.randomUUID();
  const now = new Date().toISOString();
  const linked = await db
    .select()
    .from(reservations)
    .where(
      oldRule
        ? and(
            eq(reservations.recurrenceId, oldRule.id),
            gte(reservations.recurrenceDate, cutoff),
          )
        : and(
            eq(reservations.seriesId, before.seriesId!),
            gte(reservations.startsAt, before.startsAt),
          ),
    );
  const targets = oldRule
    ? linked
    : linked.filter(
        (row) =>
          new Date(localDay(row.startsAt) + "T12:00:00Z").getUTCDay() ===
            new Date(cutoff + "T12:00:00Z").getUTCDay() &&
          localClock(row.startsAt) === localClock(before.startsAt),
      );
  const ids = targets.map((row) => row.id);
  if (!ids.includes(before.id))
    return fail("La continuidad cambió. Actualizá la agenda.");
  const logs = await db
    .select()
    .from(workLogs)
    .where(inArray(workLogs.reservationId, ids));
  const template: RecurringTemplate = oldRule
    ? JSON.parse(oldRule.templateJson)
    : {
        ...before,
        coverage: logs
          .filter((log) => log.reservationId === before.id)
          .map((log) => ({
            staffId: log.staffId,
            functionName: log.functionName,
            notes: log.notes,
            startOffsetMinutes:
              (Date.parse(log.startsAt) - Date.parse(before.startsAt)) / 60000,
            endOffsetMinutes:
              (Date.parse(log.endsAt) - Date.parse(before.startsAt)) / 60000,
          })),
      };
  const oldDuration =
    oldRule?.durationMinutes ??
    (Date.parse(before.endsAt) - Date.parse(before.startsAt)) / 60000;
  const nextTemplate: RecurringTemplate = {
    ...template,
    courtId: updates.courtId,
    coverage: template.coverage?.map((person) => ({
      ...person,
      endOffsetMinutes:
        person.startOffsetMinutes === 0 &&
        person.endOffsetMinutes === oldDuration
          ? duration
          : person.endOffsetMinutes,
    })),
  };
  const rule = {
    id: ruleId,
    seriesId: oldRule?.seriesId ?? before.seriesId!,
    templateJson: JSON.stringify(nextTemplate),
    weekday: new Date(localDay(updates.startsAt) + "T12:00:00Z").getUTCDay(),
    localTime: localClock(updates.startsAt),
    durationMinutes: duration,
    startsOn: localDay(updates.startsAt),
    endsOn: oldRule?.endsOn ? shiftDay(oldRule.endsOn, dayDelta) : null,
    active: true,
    createdBy: oldRule?.createdBy ?? before.createdBy,
    updatedAt: now,
  };
  const exceptions = oldRule
    ? await db
        .select()
        .from(recurringExceptions)
        .where(
          and(
            eq(recurringExceptions.ruleId, oldRule.id),
            gte(recurringExceptions.onDate, cutoff),
          ),
        )
    : [];
  const nextExceptions = new Set(
    exceptions.map((e) => shiftDay(e.onDate, dayDelta)),
  );
  const moves = targets.map((row) => {
    const startsAt =
      row.id === before.id ? updates.startsAt : shifted(row.startsAt, delta);
    const endsAt = shifted(startsAt, duration * 60000);
    const recurrenceDate = shiftDay(
      row.recurrenceDate ?? localDay(row.startsAt),
      dayDelta,
    );
    if (
      row.deletedAt ||
      row.status === "cancelado" ||
      (row.id === before.id && updates.status === "cancelado")
    )
      nextExceptions.add(recurrenceDate);
    return { row, startsAt, endsAt, recurrenceDate };
  });
  const outside = await db
    .select()
    .from(reservations)
    .where(
      and(
        isNull(reservations.deletedAt),
        ne(reservations.status, "cancelado"),
        eq(reservations.courtId, updates.courtId),
      ),
    );
  const occupied = outside.filter((row) => !ids.includes(row.id));
  const overlaps = (
    a: { startsAt: string; endsAt: string },
    b: { startsAt: string; endsAt: string },
  ) =>
    Date.parse(a.startsAt) < Date.parse(b.endsAt) &&
    Date.parse(b.startsAt) < Date.parse(a.endsAt);
  const activeMoves = moves.filter(
    (m) =>
      !m.row.deletedAt &&
      m.row.status !== "cancelado" &&
      (m.row.id !== before.id || updates.status !== "cancelado"),
  );
  for (let i = 0; i < activeMoves.length; i++) {
    const move = activeMoves[i];
    if (
      occupied.some((row) => overlaps(move, row)) ||
      activeMoves.slice(0, i).some((other) => overlaps(move, other))
    )
      return fail(
        `La continuidad se superpone con otra reserva el ${localDay(move.startsAt)}. No se movió ningún turno.`,
      );
  }
  // Check one-off reservations even in weeks which have not been opened yet.
  for (const row of occupied) {
    const day = localDay(row.startsAt);
    for (const offset of [-1, 0, 1]) {
      const date = shiftDay(day, offset);
      if (
        date < rule.startsOn ||
        (rule.endsOn && date > rule.endsOn) ||
        nextExceptions.has(date) ||
        new Date(date + "T12:00:00Z").getUTCDay() !== rule.weekday
      )
        continue;
      const start = new Date(
        `${date}T${rule.localTime}:00-03:00`,
      ).toISOString();
      if (
        overlaps(
          { startsAt: start, endsAt: shifted(start, duration * 60000) },
          row,
        )
      )
        return fail(
          `La continuidad se superpone con otra reserva el ${day}. No se movió ningún turno.`,
        );
    }
  }
  const otherRules = await db.select().from(recurringRules);
  const allExceptions = await db.select().from(recurringExceptions);
  for (const storedRule of otherRules) {
    const other =
      storedRule.id === oldRule?.id
        ? { ...storedRule, active: false, endsOn: shiftDay(cutoff, -1) }
        : storedRule;
    if (!other.active && !other.endsOn) continue;
    const otherTemplate = JSON.parse(other.templateJson) as RecurringTemplate;
    if (otherTemplate.courtId !== updates.courtId) continue;
    const collision = firstRecurringOverlap(
      rule,
      other,
      nextExceptions,
      new Set(
        allExceptions.filter((e) => e.ruleId === other.id).map((e) => e.onDate),
      ),
    );
    if (collision)
      return fail(
        `Hay otro turno fijo en ese horario desde el ${collision}. No se movió ningún turno.`,
      );
  }
  try {
    await db.batch([
      db
        .delete(reservationSlots)
        .where(inArray(reservationSlots.reservationId, ids)),
      ...(oldRule
        ? [
            db
              .update(recurringRules)
              .set({
                active: false,
                endsOn: shiftDay(cutoff, -1),
                updatedAt: now,
              })
              .where(eq(recurringRules.id, oldRule.id)),
          ]
        : []),
      db.insert(recurringRules).values(rule),
      ...(nextExceptions.size
        ? [
            db
              .insert(recurringExceptions)
              .values([...nextExceptions].map((onDate) => ({ ruleId, onDate })))
              .onConflictDoNothing(),
          ]
        : []),
      ...moves.map((move) =>
        db
          .update(reservations)
          .set({
            ...(move.row.id === before.id ? updates : {}),
            ...(!move.row.deletedAt && move.row.status !== "cancelado"
              ? {
                  startsAt: move.startsAt,
                  endsAt: move.endsAt,
                  courtId: updates.courtId,
                }
              : {}),
            recurrenceId: ruleId,
            recurrenceDate: move.recurrenceDate,
            version: move.row.version + 1,
            updatedAt: now,
          })
          .where(eq(reservations.id, move.row.id)),
      ),
      ...activeMoves.map((move) =>
        db.insert(reservationSlots).values(
          slotsFor(move.startsAt, move.endsAt).map((slotAt) => ({
            id: crypto.randomUUID(),
            reservationId: move.row.id,
            courtId: updates.courtId,
            slotAt,
          })),
        ),
      ),
      ...logs
        .filter(
          (log) =>
            !(
              log.reservationId === before.id &&
              coverage.some((c) => c.id === log.id)
            ),
        )
        .flatMap((log) => {
          const move = activeMoves.find((m) => m.row.id === log.reservationId);
          if (!move) return [];
          const shift =
            Date.parse(move.startsAt) - Date.parse(move.row.startsAt);
          const endShift =
            log.startsAt === move.row.startsAt && log.endsAt === move.row.endsAt
              ? Date.parse(move.endsAt) - Date.parse(move.row.endsAt)
              : shift;
          return [
            db
              .update(workLogs)
              .set({
                startsAt: shifted(log.startsAt, shift),
                endsAt: shifted(log.endsAt, endShift),
              })
              .where(eq(workLogs.id, log.id)),
          ];
        }),
      ...coverage.map((entry) =>
        db
          .insert(workLogs)
          .values({ ...entry, reservationId: before.id })
          .onConflictDoUpdate({
            target: workLogs.id,
            set: {
              staffId: entry.staffId,
              startsAt: entry.startsAt,
              endsAt: entry.endsAt,
              functionName: entry.functionName,
              notes: entry.notes,
            },
          }),
      ),
      db.insert(auditLog).values({
        id: crypto.randomUUID(),
        entityType: "reservation-series",
        entityId: ruleId,
        action: "move-continuity",
        beforeJson: JSON.stringify({
          rule: oldRule,
          reservations: targets,
          logs,
          exceptions,
        }),
        afterJson: JSON.stringify({
          rule,
          moves: moves.map((m) => ({
            id: m.row.id,
            startsAt: m.startsAt,
            endsAt: m.endsAt,
          })),
        }),
        userId,
      }),
    ]);
  } catch {
    return fail(
      "No se pudo mover la continuidad. La agenda puede haber cambiado; actualizá e intentá de nuevo.",
    );
  }
  return Response.json({
    reservation: { ...before, ...updates, recurrenceId: ruleId },
    moved: activeMoves.length,
    scope: "series",
  });
}
