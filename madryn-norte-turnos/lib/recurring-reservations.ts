import { env } from "cloudflare:workers";
import { and, eq, gte, isNotNull, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  recurringRules,
  recurringExceptions,
  reservations,
  reservationSlots,
} from "@/db/schema";

export type RecurringTemplate = {
  clientName: string;
  phone?: string;
  courtId: string;
  bookingTypeId: string;
  color: string;
  notes?: string;
  paymentMode: string;
  listPrice: number;
  finalPrice: number;
  discountType?: string;
  discountValue?: number;
  discountReason?: string;
  coverage?: {
    staffId: string;
    functionName: string;
    notes?: string;
    startOffsetMinutes: number;
    endOffsetMinutes: number;
  }[];
};
export const localDay = (value: string) =>
  new Date(Date.parse(value) - 3 * 3600000).toISOString().slice(0, 10);
export const localClock = (value: string) =>
  new Date(Date.parse(value) - 3 * 3600000).toISOString().slice(11, 16);
const addDays = (day: string, count: number) =>
  new Date(Date.parse(day + "T12:00:00Z") + count * 86400000)
    .toISOString()
    .slice(0, 10);

// Materialize only the requested window. There is no last year or last month:
// distant dates use the same durable rule, while explicit deletions persist.
export async function ensureRecurring(from: string, to: string) {
  const start = Date.parse(from),
    end = Date.parse(to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    end - start > 92 * 86400000
  )
    throw new Error("Elegí un rango de hasta 92 días.");
  const first = addDays(localDay(from), -1),
    last = localDay(to);
  const db = getDb();
  const rules = await db
    .select()
    .from(recurringRules)
    .where(
      or(eq(recurringRules.active, true), isNotNull(recurringRules.endsOn)),
    );
  if (!rules.length) return;
  const [exceptions, existing, occupiedRows] = await Promise.all([
    db
      .select()
      .from(recurringExceptions)
      .where(
        and(
          gte(recurringExceptions.onDate, first),
          lt(recurringExceptions.onDate, addDays(last, 1)),
        ),
      ),
    db
      .select({
        recurrenceId: reservations.recurrenceId,
        recurrenceDate: reservations.recurrenceDate,
      })
      .from(reservations)
      .where(
        and(
          gte(reservations.recurrenceDate, first),
          lt(reservations.recurrenceDate, addDays(last, 1)),
        ),
      ),
    db
      .select({
        courtId: reservationSlots.courtId,
        slotAt: reservationSlots.slotAt,
      })
      .from(reservationSlots)
      .where(
        and(
          gte(reservationSlots.slotAt, first + "T03:00:00.000Z"),
          lt(reservationSlots.slotAt, addDays(last, 2) + "T03:00:00.000Z"),
        ),
      ),
  ]);
  const known = new Set(
    existing.map((r) => r.recurrenceId + "|" + r.recurrenceDate),
  );
  const excluded = new Set(exceptions.map((r) => r.ruleId + "|" + r.onDate));
  const occupied = new Set(occupiedRows.map((r) => r.courtId + "|" + r.slotAt));
  const raw = env.DB;
  if (!raw) throw new Error("No se pudo abrir la agenda.");
  const statement = (
    table: string,
    row: Record<string, string | number | null>,
    guard: string,
    args: (string | number)[],
    conflict = "id",
  ) =>
    raw
      .prepare(
        `INSERT INTO ${table} (${Object.keys(row).join(",")}) SELECT ${Object.keys(
          row,
        )
          .map(() => "?")
          .join(",")} WHERE ${guard} ON CONFLICT(${conflict}) DO NOTHING`,
      )
      .bind(...Object.values(row), ...args);
  for (const rule of rules) {
    const template = JSON.parse(rule.templateJson) as RecurringTemplate;
    for (let day = first; day <= last; day = addDays(day, 1)) {
      if (
        new Date(day + "T12:00:00Z").getUTCDay() !== rule.weekday ||
        day < rule.startsOn ||
        (rule.endsOn && day > rule.endsOn)
      )
        continue;
      const key = rule.id + "|" + day;
      if (known.has(key) || excluded.has(key)) continue;
      const startsAt = new Date(
        day + "T" + rule.localTime + ":00-03:00",
      ).toISOString();
      const endsAt = new Date(
        Date.parse(startsAt) + rule.durationMinutes * 60000,
      ).toISOString();
      const slots = [];
      for (
        let time = Date.parse(startsAt);
        time < Date.parse(endsAt);
        time += 1800000
      )
        slots.push(new Date(time).toISOString());
      if (slots.some((slot) => occupied.has(template.courtId + "|" + slot)))
        continue;
      const id = "rec-" + rule.id + "-" + day;
      const activeGuard =
        "EXISTS(SELECT 1 FROM recurring_rules WHERE id=? AND starts_on<=? AND (active=1 OR ends_on IS NOT NULL) AND (ends_on IS NULL OR ends_on>=?)) AND NOT EXISTS(SELECT 1 FROM recurring_exceptions WHERE rule_id=? AND on_date=?)";
      const row = {
        id,
        client_name: template.clientName,
        phone: template.phone ?? "",
        court_id: template.courtId,
        booking_type_id: template.bookingTypeId,
        starts_at: startsAt,
        ends_at: endsAt,
        status: "confirmado",
        color: template.color,
        notes: template.notes ?? "",
        payment_mode: template.paymentMode,
        list_price: template.listPrice,
        final_price: template.finalPrice,
        discount_type: template.discountType ?? "none",
        discount_value: template.discountValue ?? 0,
        discount_reason: template.discountReason ?? "",
        series_id: rule.seriesId,
        recurrence_id: rule.id,
        recurrence_date: day,
        source: "recurring",
        created_by: rule.createdBy,
      };
      const parentGuard =
        activeGuard +
        " AND NOT EXISTS(SELECT 1 FROM reservation_slots WHERE court_id=? AND slot_at>=? AND slot_at<?) AND NOT EXISTS(SELECT 1 FROM reservations WHERE recurrence_id=? AND recurrence_date=?)";
      const childGuard =
        activeGuard +
        " AND EXISTS(SELECT 1 FROM reservations WHERE id=? AND deleted_at IS NULL AND status!='cancelado')";
      const guardArgs = [rule.id, day, day, rule.id, day];
      const statements = [
        statement("reservations", row, parentGuard, [
          ...guardArgs,
          template.courtId,
          startsAt,
          endsAt,
          rule.id,
          day,
        ]),
        ...slots.map((slot) =>
          statement(
            "reservation_slots",
            {
              id: id + "-slot-" + slot,
              reservation_id: id,
              court_id: template.courtId,
              slot_at: slot,
            },
            childGuard,
            [...guardArgs, id],
          ),
        ),
        ...(template.coverage ?? []).map((person, index) =>
          statement(
            "work_logs",
            {
              id: id + "-staff-" + index,
              reservation_id: id,
              staff_id: person.staffId,
              starts_at: new Date(
                Date.parse(startsAt) + person.startOffsetMinutes * 60000,
              ).toISOString(),
              ends_at: new Date(
                Date.parse(startsAt) + person.endOffsetMinutes * 60000,
              ).toISOString(),
              function_name: person.functionName,
              notes: person.notes ?? "",
              created_by: rule.createdBy,
            },
            childGuard,
            [...guardArgs, id],
          ),
        ),
      ];
      try {
        await raw.batch(statements);
      } catch (error) {
        // A concurrent booking may have taken the court. Other failures remain visible.
        if (!/UNIQUE constraint failed: reservation_slots/.test(String(error)))
          throw error;
      }
      known.add(key);
      slots.forEach((slot) => occupied.add(template.courtId + "|" + slot));
    }
  }
}
